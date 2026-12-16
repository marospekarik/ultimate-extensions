/**
 * Upstream merge: Merge now merges `origin/<branch>` into the Ultimate clone with no agent. A clean range merges in an
 * ownerless worktree branch that submits to the lander; a range that needs judgment goes to @ultimate as Update with
 * @ultimate does. A model runs only when the lander fails a check and wakes the branch.
 */
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { configure, defineDoc, defineExtension, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { agentDefinitions, definitionAgent, definitionFamily, hostDefault, onFamily } from '@/../../lib/agents.ts'
import { readFamilies } from '@/../../lib/families-settings.ts'
import type { ActionContext } from '@/../../server/actions.ts'
import type { ExtensionHost } from '@/../../server/extensions.ts'
import { ConversationsApi } from '@/../../extensions/conversations/api.ts'
import { Family } from '@/../../extensions/models/api.ts'
import { Standing, SubagentsApi } from '@/../../extensions/subagents/api.ts'
import { SubmissionFailed, SubmissionLanded, WorkspacesApi } from '@/../../extensions/workspaces/api.ts'
import { gitIn, handover } from './range.ts'
import type { Git } from './range.ts'
import { NOTE_KIND, STARTED_KIND } from './refs.ts'
import type { MergeState, Run } from './refs.ts'

const DIVERGENCE = 'None: clean upstream merge, no agent'
const FAMILY = 'fast'

const Runs = defineDoc<{ run?: Run }>({
  kind: 'upstream-merge.runs',
  checkpointWhen: () => false,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
export const docs = [Runs]

const isUltimateClone = (root: string) => existsSync(join(root, 'server/extensions.ts')) && existsSync(join(root, 'shared/protocol.ts'))

/** The clone, its branch and the upstream tip from local refs; throws outside an Ultimate clone on a branch. */
async function clone(host: Pick<ExtensionHost, 'projectRoot'>) {
  if (!isUltimateClone(host.projectRoot)) throw new Error('Upstream merge works only in the Ultimate clone')
  const root = await realpath(host.projectRoot)
  const git = gitIn(root)
  const branch = await git('symbolic-ref', '--short', 'HEAD')
  const head = await git('rev-parse', 'HEAD')
  const remote = await git('rev-parse', `origin/${branch}`)
  return { root, git, branch, head, remote }
}

const count = async (git: Git, range: string) => Number(await git('rev-list', '--count', range))

/** Today's Update with @ultimate input (extensions/update `mergeInput`), with why this range needs it. */
const handoverInput = (branch: string, root: string, ahead: number, behind: number, reasons: string[]) =>
  [
    `Update with @ultimate: ${branch} in ${root} has diverged from origin/${branch} (${ahead} local ${ahead === 1 ? 'commit' : 'commits'}, ${behind} new upstream), so Update now can't fast-forward it.`,
    `Merge now did not merge it with no agent because the range has ${reasons.join('; ')}.`,
    `Start a coordinator branch that merges origin/${branch} into ${branch} in its worktree: git fetch origin, then a normal git merge origin/${branch}, never a rebase, reset or force push.`,
    'It resolves the conflicts it can resolve safely, sends the unclear ones back as decisions, runs the checks and the tests covering the conflicts, and lands the merge with workspace submit.',
    'Afterwards the update item asks for any restart the upstream changes need.',
  ].join('\n')

const startedText = (range: string, commits: number) =>
  [
    `Upstream merge with no agent: Merge now merged origin (${range}, ${commits} ${commits === 1 ? 'commit' : 'commits'}) into this worktree with git merge --no-edit and submitted it with divergence "${DIVERGENCE}".`,
    'You run only if the lander reports a failed check. Then fix the cause in this worktree, commit, and workspace submit again. Never rebase, reset or force-push. For a conflict or anything unclear, message @ultimate.',
  ].join('\n')

async function refusal(host: ExtensionHost, tx: Tx, root: string) {
  const run = (await tx.doc(Runs, ROOT_CONVERSATION_ID)).run
  const live = run && (run.state === 'merging' || run.state === 'queued' || (run.state === 'failed' && run.conversation && !(await host.need(ConversationsApi).concludedIn(tx)).has(run.conversation)))
  if (run && live)
    return `Merge branch #${run.conversation} is still ${run.state === 'failed' ? 'fixing a failed check' : run.state}`
  const index = await tx.doc(host.need(WorkspacesApi).doc, ROOT_CONVERSATION_ID)
  const queued = index.queue.find((entry) => entry.source === root)
  return queued ? `The lander has a submission of #${queued.conversationId} queued` : undefined
}

let installed: { task: ReturnType<typeof mergeTask> } | undefined

function mergeTask(host: ExtensionHost) {
  type Input = { range: string; remote: string; commits: number; by: string }
  type State = { phase: 'create' } | { phase: 'merge'; id: ConversationId }
  const settle = (tx: Tx, change: Partial<Run>, id?: ConversationId) =>
    tx.doc(Runs, ROOT_CONVERSATION_ID).then((doc) => {
      if (doc.run && (id === undefined || doc.run.conversation === id)) Object.assign(doc.run, change)
      return { status: 'terminal', outcome: { status: 'completed', result: null } } as const
    })
  const failure = (error: unknown) => ({ state: 'failed' as const, reason: error instanceof Error ? error.message : String(error) })
  async function coordinatorOnFast(ctx: typeof context) {
    const definition = (await agentDefinitions(host)).definitions.find((candidate) => candidate.name === 'coordinator')
    if (!definition) throw new Error('Missing coordinator definition')
    const coordinator = onFamily(definition, FAMILY, await readFamilies(host.userHome, host.projectRoot), host.modelRuntime.getAvailableSnapshot())
    const root = await (await host.harness().conversation(ROOT_CONVERSATION_ID, ctx))!.agent(ctx)
    return { coordinator, agent: definitionAgent(coordinator, { ...root, ...(await hostDefault(host)) }, host.modelRuntime) }
  }
  return defineTask<Input, State, null>({
    name: 'upstream-merge.merge',
    version: 1,
    initial: () => ({ phase: 'create' }),
    phases: {
      create: async (task, runtime, ctx) => {
        const { range, commits, by } = task.input
        let fast
        try {
          fast = await coordinatorOnFast(ctx)
        } catch (error) {
          await runtime.commit((tx) => settle(tx, failure(error)), ctx)
          return
        }
        const { coordinator, agent } = fast
        await runtime.commit(async (tx) => {
          const { id } = await tx.createConversation({ ownership: { kind: 'ownerless' } })
          await configure(tx, id, {
            cwd: host.projectRoot,
            instructions: coordinator.instructions,
            ...(agent.model ? { model: agent.model } : {}),
            ...(agent.thinkingLevel ? { thinkingLevel: agent.thinkingLevel } : {}),
          })
          const metadata = await tx.doc(host.metadata, id)
          metadata.title = `Upstream merge: ${commits} ${commits === 1 ? 'commit' : 'commits'}`
          metadata.label = 'coordinator'
          ;(await tx.doc(Family, id)).name = definitionFamily(coordinator, agent)
          await host.need(WorkspacesApi).create(tx, id, host.projectRoot)
          await tx.appendEntry(id, {
            kind: STARTED_KIND,
            data: { range, commits, by },
            model: [{ role: 'user', content: startedText(range, commits), timestamp: Date.now() }],
          })
          const doc = await tx.doc(Runs, ROOT_CONVERSATION_ID)
          if (doc.run) doc.run.conversation = id
          return { status: 'running', checkpoint: { phase: 'merge', id } }
        }, ctx)
      },
      merge: async (task, runtime, ctx) => {
        const { id } = task.state.checkpoint as { id: ConversationId }
        const workspaces = host.need(WorkspacesApi)
        let change: Partial<Run>
        try {
          const kept = await workspaces.ready(id, ctx)
          if (kept) throw new Error(`The worktree is not ready: ${JSON.stringify(kept)}`)
          const git = gitIn((await workspaces.get(id, ctx))!.path)
          const mergedBeforeARestart = await git('merge-base', '--is-ancestor', task.input.remote, 'HEAD').then(() => true, () => false)
          if (!mergedBeforeARestart)
            await git('merge', '--no-edit', task.input.remote).catch(async (error: unknown) => {
              await git('merge', '--abort')
              throw error
            })
          // `submit` exists only in Maros's fork; upstream's WorkspaceService lacks it, so the merge falls to the agent.
          // Read it through `get`: the service handle is a Proxy without a `has` trap, so `'submit' in` is always false.
          type Submit = (id: ConversationId, divergence: string, ctx: Parameters<typeof workspaces.ready>[1]) => Promise<unknown>
          const submit = (workspaces as { submit?: Submit }).submit
          if (typeof submit !== 'function') throw new Error('This Ultimate has no workspace submit.')
          await submit(id, DIVERGENCE, ctx)
          change = { state: 'queued' }
        } catch (error) {
          change = failure(error)
        }
        await runtime.commit(async (tx) => {
          if (change.reason)
            await host.need(ConversationsApi).submitAfter(tx, id, {
              type: 'input',
              requestId: `upstream-merge.failed:${task.input.range}`,
              content: `Merge now could not merge and submit with no agent: ${change.reason}\nFinish the merge of ${task.input.remote} in this worktree (git merge, never a rebase, reset or force push), run the checks, and workspace submit. Message @ultimate for anything unclear.`,
              whenBusy: 'followUp',
            })
          return settle(tx, change, id)
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) => runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

export default function upstreamMerge(host: ExtensionHost) {
  host.need(WorkspacesApi)
  host.need(ConversationsApi)
  host.need(SubagentsApi)
  const ours = async (tx: Tx, conversation: ConversationId) => {
    const doc = await tx.doc(Runs, ROOT_CONVERSATION_ID)
    return doc.run?.conversation === conversation ? doc : undefined
  }
  host.react(
    'landed',
    [SubmissionLanded],
    async (tx, { data }) => {
      const doc = await ours(tx, data.conversationId)
      if (!doc?.run) return
      const fixedByItsModel = doc.run.state === 'failed'
      Object.assign(doc.run, { state: 'landed', sha: data.sha, ...(fixedByItsModel ? { fixed: true } : {}) })
      delete doc.run.reason
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      if (ultimate === undefined) return
      const content = `Upstream merge landed ${fixedByItsModel ? `after branch #${data.conversationId} fixed a failed check` : 'with no agent'}: ${doc.run.range} (${doc.run.commits} upstream ${doc.run.commits === 1 ? 'commit' : 'commits'}) as ${data.sha.slice(0, 9)} on ${data.target}${data.pushed ? `, pushed to ${data.pushed}` : ''}. Merge branch #${data.conversationId} is concluded.`
      await host.need(ConversationsApi).submitAfter(tx, ultimate, {
        type: 'write',
        requestId: `upstream-merge:${data.submission}`,
        entry: { kind: NOTE_KIND, data: { sha: data.sha, range: doc.run.range, branch: data.conversationId, fixed: fixedByItsModel }, model: [{ role: 'user', content, timestamp: Date.now() }] },
      })
    },
    { from: 'now' },
  )
  host.react(
    'failed',
    [SubmissionFailed],
    async (tx, { data }) => {
      const doc = await ours(tx, data.conversationId)
      if (doc?.run) Object.assign(doc.run, { state: 'failed', reason: data.reason })
    },
    { from: 'now' },
  )
  installed = { task: mergeTask(host) }
  return defineExtension({ name: 'upstream-merge', tasks: [installed.task] })
}

const reasonsByRange = new Map<string, Promise<string[]>>()
const reasonsOf = (git: Git, head: string, remote: string) => {
  const key = `${head}..${remote}`
  if (!reasonsByRange.has(key)) reasonsByRange.set(key, handover(git, head, remote).catch((error: unknown) => {
    reasonsByRange.delete(key)
    throw error
  }))
  return reasonsByRange.get(key)!
}

export const pollActions = ['state']

export const actions = {
  async state(_args: unknown, { host }: ActionContext): Promise<MergeState> {
    if (!isUltimateClone(host.projectRoot)) return { behind: 0, ahead: 0, commits: [], reasons: [] }
    const { root, git, branch, head, remote } = await clone(host)
    const behind = await count(git, `HEAD..${remote}`)
    const log = behind ? await git('log', '-5', '--format=%h%x09%s', `HEAD..${remote}`) : ''
    const [ahead, reasons, refused, run] = await Promise.all([
      count(git, `${remote}..HEAD`),
      behind ? reasonsOf(git, head, remote) : [],
      host.harness().commit((tx) => refusal(host, tx, root), context),
      host.harness().snapshot(Runs, ROOT_CONVERSATION_ID, context).then((doc) => doc?.run),
    ])
    return {
      branch,
      behind,
      ahead,
      commits: log.split('\n').filter(Boolean).map((line) => {
        const [sha, subject] = line.split('\t') as [string, string]
        return { sha, subject }
      }),
      reasons,
      ...(refused ? { refused } : {}),
      ...(run ? { run } : {}),
    }
  },
  async merge(_args: unknown, { host, by }: ActionContext): Promise<Run> {
    if (by.source === 'agent') throw new Error("Merge now is the user's alone: ask the user to press it in the upstream chip")
    const { root, branch, git } = await clone(host)
    await git('fetch', '--quiet', 'origin', branch)
    const { head, remote } = await clone(host)
    const range = `${head.slice(0, 9)}..${remote.slice(0, 9)}`
    const [behind, ahead] = await Promise.all([count(git, `HEAD..${remote}`), count(git, `${remote}..HEAD`)])
    if (!behind) throw new Error(`${branch} already has origin/${branch}`)
    const reasons = await reasonsOf(git, head, remote)
    const ultimate = reasons.length ? await host.need(SubagentsApi).standing('ultimate', context) : undefined
    const run = await host.harness().commit(async (tx) => {
      const refused = await refusal(host, tx, root)
      if (refused) throw new Error(`${refused}: Merge now waits for it`)
      const run: Run = { range, commits: behind, at: Date.now(), state: ultimate === undefined ? 'merging' : 'handed', conversation: ultimate ?? (0 as ConversationId), ...(reasons.length ? { reasons } : {}) }
      ;(await tx.doc(Runs, ROOT_CONVERSATION_ID)).run = run
      if (ultimate === undefined)
        await tx.createTask(installed!.task, { range, remote, commits: behind, by: by.source }, { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' }, background: true })
      return run
    }, context)
    if (ultimate !== undefined) {
      const conversation = (await host.harness().conversation(ultimate, context))!
      await conversation.submit(
        { type: 'input', content: handoverInput(branch, root, ahead, behind, reasons), requestId: `update-merge:${head}..${remote}`, whenBusy: 'followUp' },
        context,
      )
    }
    host.harness().resume()
    return run
  },
}
