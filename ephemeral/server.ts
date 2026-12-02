import { randomBytes } from 'node:crypto'
import { copyFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import { AgentDoc, defineDoc, defineEntry, defineExtension, defineTask, defineTool, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Agent, ConversationId, EntryId, Harness, SettledSubmissionRecord, TaskId, TaskRuntime, Tx } from '@earendil-works/pi-durable'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { arr, obj, opt, str } from '@earendil-works/pi-schema'
import { RESULT_KIND, RUNS_KIND } from './types.ts'
import type { Result, Run, RunState } from './types.ts'

type Api = { readonly name: string }
type Host = {
  ultimateRoot: string
  projectRoot: string
  userHome: string
  home: string
  modelRuntime: unknown
  metadata: unknown
  harness(): Harness
  onOpen(callback: () => Promise<void>): void
  need<S>(api: Api & { readonly service?: S }): S
}
type Definition = { name: string }
type Subagents = {
  createChild(tx: Tx, options: Record<string, unknown>): Promise<{ id: ConversationId }>
}
type Messages = { answerText(tx: Tx, id: ConversationId, entry: EntryId): Promise<string> }
type Settled = {
  submitAndSleep(runtime: unknown, to: unknown, draft: unknown, checkpoint: unknown, ctx: Context): Promise<void>
  settledSubmission(runtime: unknown, ctx: Context): Promise<SettledSubmissionRecord>
}

const DEFINITION = 'ephemeral'
const KEEP = ['ephemeral', 'parallel', 'models', 'model-trace', 'claude-code', 'fast']
const DEFAULT_TIMEOUT = 600
const INLINE_ANSWER = 8000
const PREVIEW_LINES = 12

const Runs = defineDoc<{ runs: Run[] }>({
  kind: RUNS_KIND,
  checkpointWhen: () => false,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ runs: [] }),
})
export const docs = [Runs]

const ResultEntry = defineEntry<Result>(RESULT_KIND)

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .slice(0, 6)
    .join('-')
    .slice(0, 60) || 'task'

/** The bwrap jail one sandbox_bash call runs in: no network, no home, only the run's in (read-only), out and work. */
function jailed(dir: string, command: string) {
  const args = [
    'systemd-run', '--user', '--scope', '-q', '-p', 'TasksMax=512', '-p', 'MemoryMax=4G',
    '/usr/bin/bwrap', '--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session',
    '--cap-drop', 'ALL', '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/work',
    '--setenv', 'LANG', 'C.UTF-8',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/sbin', '/sbin',
    '--ro-bind', '/etc/ld.so.cache', '/etc/ld.so.cache', '--ro-bind', '/etc/alternatives', '/etc/alternatives',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--ro-bind', join(dir, 'in'), '/in', '--bind', join(dir, 'out'), '/out', '--bind', join(dir, 'work'), '/work',
    '--chdir', '/work', '/usr/bin/bash', '-c', command,
  ]
  return `exec ${args.map(quote).join(' ')}`
}

/** Regular files under `root`, relative to it; symlinks and other special files are skipped, never followed. */
async function regularFiles(root: string) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(root, join(entry.parentPath, entry.name)))
}

async function find(harness: Harness, test: (run: Run) => boolean, ctx: Context = context) {
  return (await harness.snapshot(Runs, ROOT_CONVERSATION_ID, ctx))?.runs.find(test)
}

async function change(tx: Tx, id: string, edit: (run: Run) => void) {
  const run = (await tx.doc(Runs, ROOT_CONVERSATION_ID)).runs.find((candidate) => candidate.id === id)
  if (run) edit(run)
}

export default async function ephemeral(host: Host) {
  const load = <T>(path: string) => import(/* @vite-ignore */ join(host.ultimateRoot, path)) as Promise<T>
  const [{ SubagentsApi }, { MessagesApi }, settled, { agentDefinitions }] = await Promise.all([
    load<{ SubagentsApi: Api & { readonly service?: Subagents } }>('extensions/subagents/api.ts'),
    load<{ MessagesApi: Api & { readonly service?: Messages } }>('extensions/messages/api.ts'),
    load<Settled>('lib/settled.ts'),
    load<{ agentDefinitions(host: Host): Promise<{ definitions: Definition[] }> }>('lib/agents.ts'),
  ])
  const dirOf = (id: string) => join(host.home, 'ephemeral', id)
  const reportsFolder = join(host.userHome, '.ultimate', 'reports', basename(host.home))
  host.onOpen(async () => {
    const live = new Set((await host.harness().snapshot(Runs, ROOT_CONVERSATION_ID, context))?.runs.filter((run) => run.state === 'running').map((run) => run.id))
    for (const id of await readdir(join(host.home, 'ephemeral')).catch(() => [] as string[]))
      if (!live.has(id)) await rm(dirOf(id), { recursive: true, force: true })
  })

  async function report(run: Run, answer: string) {
    await mkdir(reportsFolder, { recursive: true })
    const marker = `Ephemeral run ${run.id}`
    let name = `${day(run.startedAt)}-${slug(run.task)}.md`
    const taken = await readFile(join(reportsFolder, name), 'utf8').catch(() => undefined)
    if (taken !== undefined && !taken.includes(marker)) name = name.replace(/\.md$/, `-${run.id}.md`)
    const files = await regularFiles(join(dirOf(run.id), 'out'))
    const folder = name.replace(/\.md$/, '')
    for (const file of files) {
      await mkdir(dirname(join(reportsFolder, folder, file)), { recursive: true })
      await copyFile(join(dirOf(run.id), 'out', file), join(reportsFolder, folder, file))
    }
    const task = run.task.split('\n').map((line) => `> ${line}`).join('\n')
    const listed = files.length ? `\n\n## Files\n\n${files.map((file) => `- [${file}](/.reports/${folder}/${file})`).join('\n')}\n` : ''
    const header = `# ${run.task.split('\n')[0].slice(0, 100)}\n\n${task}\n\n${marker}, ${run.model ?? 'default model'}, ${day(run.startedAt)}.\n\n---\n\n`
    await writeFile(join(reportsFolder, name), header + answer.trim() + '\n' + listed)
    return { name, path: join(reportsFolder, name), files }
  }

  function resultText(run: Run, path: string | undefined, answer: string) {
    const head = `[ephemeral run ${run.id} ${run.state}]`
    if (run.state !== 'done') return `${head} ${run.error ?? ''}`.trim()
    const files = run.files?.length ? ` Files from /out: ${run.files.join(', ')} (in the folder next to it).` : ''
    const body = answer.length <= INLINE_ANSWER ? `\n\n${answer.trim()}` : `\n\nFirst lines:\n${run.preview ?? ''}\n\nRead the whole report from the file.`
    return `${head} Report: ${path} (link it as [report](/.reports/${run.report})).${files}${body}`
  }

  type Checkpoint = { phase: 'prepare' } | { phase: 'submit'; child: ConversationId } | { phase: 'settled'; child: ConversationId }
  type Runtime = TaskRuntime<{ run: string }, Checkpoint, null, object>

  async function end(runtime: Runtime, id: string, state: RunState, fields: Partial<Run>, answer: string, ctx: Context) {
    const caller = (await find(host.harness(), (run) => run.id === id, ctx))!.conversation as ConversationId
    const handle = await runtime.conversation(caller, ctx)
    await runtime.commit(async (tx) => {
      let text = ''
      await change(tx, id, (run) => {
        Object.assign(run, fields, { state, endedAt: Date.now() })
        delete run.stopping
        text = resultText(run, run.report && join(reportsFolder, run.report), answer)
      })
      const run = (await tx.doc(Runs, ROOT_CONVERSATION_ID)).runs.find((candidate) => candidate.id === id)!
      if (handle)
        await handle.admit(tx, {
          type: 'input',
          content: text,
          entry: {
            kind: ResultEntry.kind,
            data: { run: id, state, ...(run.report ? { report: run.report } : {}), ...(run.error ? { error: run.error } : {}) },
          },
          whenBusy: 'steer',
          onAbort: 'keep',
          requestId: `ephemeral:${id}:result`,
        })
      return { status: 'terminal', outcome: state === 'stopped' ? { status: 'aborted' } : { status: 'completed', result: null } }
    }, ctx)
    await rm(dirOf(id), { recursive: true, force: true })
  }

  const RunTask = defineTask<{ run: string }, Checkpoint, null>({
    name: 'ephemeral.run',
    version: 1,
    initial: () => ({ phase: 'prepare' }),
    phases: {
      prepare: async (task, runtime, ctx) => {
        const id = task.input.run
        try {
          const run = (await find(host.harness(), (item) => item.id === id, ctx))!
          const dir = dirOf(id)
          await rm(dir, { recursive: true, force: true })
          for (const sub of ['in', 'out', 'work']) await mkdir(join(dir, sub), { recursive: true })
          for (const input of run.inputs) await cp(input, join(dir, 'in', basename(input)), { recursive: true, verbatimSymlinks: true })
          const definition = (await agentDefinitions(host)).definitions.find((item) => item.name === DEFINITION)
          if (!definition) throw new Error(`The ${DEFINITION} agent definition is missing; it ships in the extension's agents/ folder`)
          const parent: Agent = await runtime.agent(ctx)
          const model = run.model?.split('/')
          await runtime.commit(async (tx) => {
            const child = await host.need(SubagentsApi).createChild(tx, {
              owner: { kind: 'task', taskId: task.id },
              definition,
              parentAgent: parent,
              modelRuntime: host.modelRuntime,
              metadata: host.metadata,
              label: DEFINITION,
              title: `ephemeral · ${run.task.split('\n')[0].slice(0, 60)}`,
              cwd: join(dir, 'work'),
              excludeExtensions: parent.extensions.map((extension) => extension.name).filter((name) => !KEEP.includes(name)),
              ...(model ? { model: { provider: model[0], modelId: model.slice(1).join('/') } } : {}),
            })
            const used = (await tx.doc(AgentDoc, child.id)).model
            await change(tx, id, (item) => {
              item.child = child.id
              if (used) item.model = `${used.provider}/${used.modelId}`
            })
            return { status: 'running', checkpoint: { phase: 'submit', child: child.id } }
          }, ctx)
        } catch (error) {
          if (runtime.signal.aborted) throw error
          await end(runtime, id, 'failed', { error: message(error) }, '', ctx)
        }
      },
      submit: async (task, runtime, ctx) => {
        const { child } = task.state.checkpoint
        const run = (await find(host.harness(), (item) => item.id === task.input.run, ctx))!
        const inputs = run.inputs.map((input) => `/in/${basename(input)}`)
        const content = `${run.task}\n\n${inputs.length ? `Your input files (read-only): ${inputs.join(', ')}.` : 'You were given no input files.'}`
        await settled.submitAndSleep(runtime, await runtime.conversation(child, ctx), { type: 'input', content, requestId: `ephemeral:${run.id}` }, { phase: 'settled', child }, ctx)
      },
      settled: async (task, runtime, ctx) => {
        const id = task.input.run
        const result = await settled.settledSubmission(runtime, ctx)
        if (result.status !== 'done' || result.type !== 'input') {
          await end(runtime, id, 'failed', { error: `The agent ended without an answer (${'reason' in result ? result.reason : result.status}).` }, '', ctx)
          return
        }
        let answer = ''
        await runtime.commit(async (tx) => {
          answer = await host.need(MessagesApi).answerText(tx, result.conversationId, result.answer)
        }, ctx)
        const run = (await find(host.harness(), (item) => item.id === id, ctx))!
        try {
          const written = await report(run, answer)
          const preview = answer.trim().split('\n').slice(0, PREVIEW_LINES).join('\n')
          await end(runtime, id, 'done', { report: written.name, files: written.files, preview }, answer, ctx)
        } catch (error) {
          await end(runtime, id, 'failed', { error: `Writing the report failed: ${message(error)}` }, '', ctx)
        }
      },
    },
    abort: async (task, runtime, ctx) => {
      await end(runtime, task.input.run, 'stopped', { error: 'Stopped; its sandbox is deleted.' }, '', ctx)
    },
  })

  const bash = createBashTool({
    prepare: async (execution, api, ctx) => {
      const run = await find(host.harness(), (item) => item.child === api.conversationId && item.state === 'running', ctx)
      if (!run) throw new Error('sandbox_bash runs only inside an ephemeral run; start one with the ephemeral tool')
      execution.command = jailed(dirOf(run.id), execution.command)
      execution.cwd = join(dirOf(run.id), 'work')
    },
  })
  const sandboxBash = defineTool({
    ...bash,
    name: 'sandbox_bash',
    deferred: true,
    description:
      'Run a bash command in your sandbox: /in holds your input files (read-only), /out is where files you hand back go, /work is your working directory and persists between calls; /tmp is fresh each call. No network and no other files. python3, jq, awk, sed, git and coreutils are installed. Output is truncated to the last 2000 lines or 50KB. Default timeout 600 s.',
    execute: (args, api, ctx) => bash.execute({ ...args, timeout: args.timeout ?? DEFAULT_TIMEOUT }, api, ctx),
  })

  const tool = defineTool({
    name: 'ephemeral',
    replay: 'safe',
    description:
      "Hand one self-contained task to a fresh, throwaway agent: it starts with no memory, no history, no project context and no knowledge of other runs, works in a sandbox with your input files read-only at /in and no network (web_search and web_fetch only), and its sandbox is deleted when it answers. Returns at once with a run id; a card shows the run, the answer goes to the project's reports folder with any files it left in /out, and the result arrives as an input when it ends: never poll for it. Write the task so a stranger can do it: what to do, the shape of the answer, and which inputs matter.",
    parameters: obj({
      task: str({ description: 'The self-contained task' }),
      inputs: opt(arr(str(), { description: 'Files or folders to copy read-only into /in, relative to your working directory' })),
      model: opt(str({ description: 'provider/modelId; default: the ephemeral definition’s family (tiny)' })),
    }),
    async execute(args, api, ctx) {
      if (!args.task.trim()) throw new Error('task must not be empty')
      if (args.model && !/^[\w.-]+\/[\w.:/-]+$/.test(args.model)) throw new Error('model must be provider/modelId')
      const cwd = (await api.agent(ctx)).cwd ?? host.projectRoot
      const inputs = (args.inputs ?? []).map((input) => resolve(cwd, input))
      for (const input of inputs)
        await stat(input).catch(() => {
          throw new Error(`Input ${input} does not exist`)
        })
      const names = inputs.map((input) => basename(input))
      const twice = names.find((name, index) => names.indexOf(name) !== index)
      if (twice) throw new Error(`Two inputs are named ${twice}; /in keeps one name each, so pass their parent folder instead`)
      const item = await api.commit(async (tx) => {
        const state = await tx.doc(Runs, ROOT_CONVERSATION_ID)
        const known = state.runs.find((run) => run.conversation === api.conversationId && run.call === api.callId)
        if (known) return { ...known }
        const id = randomBytes(4).toString('hex')
        const taskId = Number(await tx.createTask(RunTask, { run: id }, { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' }, background: true }))
        const created: Run = {
          id,
          taskId,
          conversation: api.conversationId,
          call: api.callId,
          task: args.task.trim(),
          inputs,
          ...(args.model ? { model: args.model } : {}),
          startedAt: Date.now(),
          state: 'running',
        }
        state.runs.push(created)
        return { ...created }
      }, ctx)
      await api.details({ run: item.id }, ctx)
      return {
        output: [{ type: 'text', text: `Started ephemeral run ${item.id}. Its card shows progress; the result arrives as an input when it ends. Do not poll for it.` }],
        details: { run: item.id },
      }
    },
  })

  return defineExtension({ name: 'ephemeral', tasks: [RunTask], tools: [tool, sandboxBash] })
}

type Ctx = { host: Host }

export const actions = {
  async stop(args: unknown, { host }: Ctx) {
    const id = (args as { run?: unknown } | null)?.run
    if (typeof id !== 'string' || !/^[0-9a-f]{8}$/.test(id)) throw new Error('run must be a run id')
    const run = await find(host.harness(), (item) => item.id === id)
    if (!run) throw new Error(`No ephemeral run ${id}`)
    if (run.state !== 'running' || run.taskId === undefined) return { stopped: false }
    await host.harness().commit((tx) => change(tx, id, (item) => (item.stopping = true)), context)
    await host.harness().abortTask(run.taskId as TaskId, context)
    return { stopped: true }
  },
}
