import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { PrResult, PullResult, PushResult, SyncState } from './refs.ts'

type Git = (...args: string[]) => Promise<string>
type Standing = { branch: string; remote: string; ahead: number; behind: number; refused?: string; diverged?: true }
type Exec = (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ stdout: string }>

type Merged = { before: string; after: string; behind: number; lockfile: boolean; restore?: string }
type Lock = { close(): Promise<void> }

/** Loaded once by `server.ts` from `host.ultimateRoot` (a user extension cannot import the clone): what the v2 clone still has, then this file's own git helpers. */
export type Lib = {
  exec: Exec
  acquireLock(path: string, value: { pid: number }, waitMs?: number): Promise<Lock>
  githubRepo(root: string): Promise<string | undefined>
  Refusal: new (message: string) => Error
  cloneLock: string
  FETCH_EVERY: number
  gitIn(root: string): Git
  gitPath(git: Git, root: string, name: string): Promise<string>
  fetchedAt(git: Git, root: string): Promise<number | undefined>
  withLock<T>(file: string, work: () => Promise<T>): Promise<T | undefined>
  standingUpstream(git: Git): Promise<Standing>
  conflictsPredicted(root: string, remote: string): Promise<boolean | undefined>
  fastForwardUpstream(git: Git, admit?: () => Promise<string | undefined>, merge?: (standing: Standing) => Promise<Merged>): Promise<Merged>
  mergeUpstream(git: Git, conflicts: boolean | undefined, standing: Standing): Promise<Merged>
  quoteMentions(text: string): string
}

export const lib = {} as Lib
export async function loadLib(ultimateRoot: string) {
  const load = <T>(path: string) => import(/* @vite-ignore */ `${ultimateRoot}/lib/${path}`) as Promise<T>
  const [ex, lock, identity] = await Promise.all([
    load<Pick<Lib, 'exec'>>('exec.ts'),
    load<Pick<Lib, 'acquireLock'>>('lock.ts'),
    load<Pick<Lib, 'githubRepo'>>('project-identity.ts'),
  ])
  Object.assign(lib, ex, lock, identity, local)
}

const noneOn = (code: number | string) => (error: unknown) => {
  if ((error as { code?: unknown }).code === code) return undefined
  throw error
}

class Refusal extends Error {}

/** Shares the update extension's clone-wide lock, so a fetch here and an update there never overlap. */
const cloneLock = 'ultimate-update.lock'

const gitIn =
  (root: string): Git =>
  async (...args) => {
    try {
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      return (await lib.exec('git', args, { cwd: root, env, timeout: 120_000 })).stdout.trim()
    } catch (error) {
      const { code, stderr = '' } = error as { code?: string | number; stderr?: string }
      throw Object.assign(new Error(`git ${args[0]} failed: ${stderr.trim() || String(error)}`, { cause: error }), { code })
    }
  }

async function gitPath(git: Git, root: string, name: string) {
  const path = await git('rev-parse', '--git-path', name)
  return isAbsolute(path) ? path : join(root, path)
}

const fetchedAt = async (git: Git, root: string) =>
  stat(await gitPath(git, root, 'FETCH_HEAD')).then((info) => info.mtimeMs, noneOn('ENOENT'))

async function withLock<T>(file: string, work: () => Promise<T>): Promise<T | undefined> {
  let held: Lock
  try {
    held = await lib.acquireLock(file, { pid: process.pid })
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Ultimate core already owns')) return undefined
    throw error
  }
  try {
    return await work()
  } finally {
    await held.close()
  }
}

async function standingUpstream(git: Git): Promise<Standing> {
  const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD').catch(noneOn(1))
  const result: Standing = { branch: branch || 'HEAD', remote: '', ahead: 0, behind: 0 }
  if (!branch) {
    result.refused = 'The checkout is on a detached HEAD'
    return result
  }
  const upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{upstream}`).catch(noneOn(128))
  if (!upstream) {
    result.refused = `${branch} has no upstream; set one with git branch --set-upstream-to`
    return result
  }
  const [ahead = 0, behind = 0] = (await git('rev-list', '--left-right', '--count', `${branch}...${upstream}`)).split(/\s+/).map(Number)
  Object.assign(result, { remote: upstream, ahead, behind })
  if (await git('status', '--porcelain', '--untracked-files=no')) result.refused = 'The checkout has uncommitted changes'
  else if (ahead && behind) {
    result.refused = `${branch} has diverged from ${upstream}`
    result.diverged = true
  }
  return result
}

async function fastForwardUpstream(
  git: Git,
  admit?: () => Promise<string | undefined>,
  merge?: (standing: Standing) => Promise<Merged>,
): Promise<Merged> {
  if (await git('status', '--porcelain', '--untracked-files=no')) throw new Refusal('The checkout has uncommitted changes')
  const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => {
    throw new Refusal('The checkout is on a detached HEAD')
  })
  const upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{upstream}`).catch(() => {
    throw new Refusal(`${branch} has no upstream; set one with git branch --set-upstream-to`)
  })
  await git('fetch', '--quiet', upstream.split('/')[0])
  const state = await standingUpstream(git)
  if (state.refused) {
    if (state.diverged && merge) return await merge(state)
    throw new Refusal(state.refused)
  }
  const refused = state.behind ? await admit?.() : undefined
  if (refused) throw new Refusal(refused)
  const before = await git('rev-parse', 'HEAD')
  const lockfile = !!state.behind && !!(await git('diff', '--name-only', 'HEAD', state.remote, '--', 'pnpm-lock.yaml'))
  if (state.behind) await git('merge', '--ff-only', '--quiet', state.remote)
  return { ...state, before, after: await git('rev-parse', 'HEAD'), lockfile }
}

async function conflictsPredicted(root: string, remote: string): Promise<boolean | undefined> {
  try {
    await lib.exec('git', ['merge-tree', '--write-tree', 'HEAD', remote], {
      cwd: root,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeout: 120_000,
    })
    return false
  } catch (error) {
    return (error as { code?: unknown }).code === 1 ? true : undefined
  }
}

const RESTORE_PREFIX = 'refs/ultimate-update/pre-'
const KEEP_DAYS = 30

const stamped = (ref: string) => {
  const match = /(\d{8})-(\d{6})-/.exec(ref.slice(RESTORE_PREFIX.length))
  if (!match) return undefined
  const [date, time] = match.slice(1)
  return new Date(
    Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)),
    Number(time.slice(0, 2)), Number(time.slice(2, 4)), Number(time.slice(4, 6)),
  )
}

async function saveRestore(git: Git, head: string): Promise<string> {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const ref = `${RESTORE_PREFIX}${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${head.slice(0, 12)}`
  await git('update-ref', ref, head)
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60_000
  const others = (await git('for-each-ref', '--format=%(refname)', `${RESTORE_PREFIX}*`)).split('\n').filter(Boolean)
  for (const other of others) {
    const stamp = stamped(other)
    if (!stamp || stamp.getTime() >= cutoff) continue
    await git('update-ref', '-d', other).catch(() => undefined)
  }
  return ref
}

async function mergeUpstream(git: Git, predicted: boolean | undefined, state: Standing): Promise<Merged> {
  if (predicted) throw new Refusal(`merging ${state.remote} into ${state.branch} would conflict`)
  const before = await git('rev-parse', 'HEAD')
  const restore = await saveRestore(git, before)
  try {
    await git('merge', '--no-edit', state.remote)
  } catch {
    let undone = true
    try {
      await git('merge', '--abort')
    } catch {
      undone = false
    }
    if (undone) await git('update-ref', '-d', restore).catch(() => undefined)
    throw new Refusal(
      `the merge of ${state.remote} conflicted; nothing was changed. Redo it by hand, or ask @ultimate to merge it on a branch`,
    )
  }
  return {
    ...state,
    before,
    after: await git('rev-parse', 'HEAD'),
    lockfile: !!(await git('diff', '--name-only', before, state.remote, '--', 'pnpm-lock.yaml')),
    restore,
  }
}

function quoteMentions(text: string): string {
  return text
    .split(/((`+)[\s\S]*?\2)/)
    .map((part, index) =>
      index % 3 === 0
        ? part.replace(/(?<![\w`])@[A-Za-z0-9][A-Za-z0-9-]*(?:\/[A-Za-z0-9][\w.-]*)?/g, '`$&`')
        : index % 3 === 1
          ? part
          : '',
    )
    .join('')
}

const local = {
  Refusal, cloneLock, FETCH_EVERY: 60 * 60_000, gitIn, gitPath, fetchedAt, withLock,
  standingUpstream, conflictsPredicted, fastForwardUpstream, mergeUpstream, quoteMentions,
}

export type Run = (
  file: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
) => Promise<{ stdout: string }>

export type Context = {
  protectedBranches: string[]
  defaultBranch?: string
}

async function upstreamOf(git: Git, branch: string) {
  const remote = await git('config', `branch.${branch}.remote`).catch(() => '')
  const merge = await git('config', `branch.${branch}.merge`).catch(() => '')
  return remote && merge ? { remote, branch: merge.replace(/^refs\/heads\//, '') } : undefined
}

export async function fetchIfDue(git: Git, root: string, now: number, force = false) {
  const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => '')
  const upstream = branch ? await upstreamOf(git, branch) : undefined
  if (!upstream) return undefined
  const lock = await lib.gitPath(git, root, lib.cloneLock)
  return lib.withLock(lock, async () => {
    const last = await lib.fetchedAt(git, root)
    if (!force && last !== undefined && now - last < lib.FETCH_EVERY) return undefined
    return git('fetch', '--quiet', upstream.remote).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
  })
}

export async function stateOf(git: Git, root: string, context: Context): Promise<SyncState> {
  const standing = await lib.standingUpstream(git)
  const dirty = Boolean(await git('status', '--porcelain', '--untracked-files=no'))
  const branch =
    standing.branch === 'HEAD' && standing.refused?.includes('detached') ? '' : standing.branch
  const state: SyncState = {
    root,
    ...(branch ? { branch } : {}),
    ahead: standing.ahead,
    behind: standing.behind,
    dirty,
    commits: [],
    protected: branch !== '' && context.protectedBranches.includes(branch),
  }
  const at = await lib.fetchedAt(git, root)
  if (at !== undefined) state.fetchedAt = at
  const repo = await lib.githubRepo(root)
  if (repo) state.repo = repo.replace(/^github\.com\//, '')
  const base = branch && context.defaultBranch !== branch ? context.defaultBranch : undefined
  if (base) state.base = base
  if (!branch || !standing.remote) {
    return { ...state, ...(standing.refused ? { pullRefused: standing.refused } : {}) }
  }
  state.upstream = standing.remote
  if (standing.behind) {
    const log = await git('log', '-5', '--format=%h%x09%s', `${branch}..${standing.remote}`)
    state.commits = log
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ...subject] = line.split('\t')
        return { sha, subject: subject.join('\t') }
      })
  }
  if (standing.diverged) {
    state.diverged = true
    const predicted = await lib.conflictsPredicted(root, standing.remote)
    if (predicted !== undefined) state.conflicts = predicted
  }
  if (standing.behind) {
    if (dirty)
      state.pullRefused = 'The checkout has uncommitted changes: commit or discard them, then pull'
    else if (state.conflicts) {
      state.pullRefused = `Merging ${standing.remote} into ${branch} would conflict`
      state.merge = true
    }
  }
  if (standing.ahead) {
    const refused = pushRefusal(state)
    if (refused) state.pushRefused = refused
  }
  return state
}

export function pushRefusal(state: SyncState): string | undefined {
  if (!state.branch) return 'The checkout is on a detached HEAD: check out a branch, then push'
  if (!state.upstream)
    return `${state.branch} has no upstream: set one with git branch --set-upstream-to`
  if (state.protected)
    return `${state.branch} is protected: push a branch of its own and open a PR instead`
  if (state.dirty) return 'The checkout has uncommitted changes: commit or discard them, then push'
  if (state.behind && state.ahead)
    return `${state.branch} has diverged from ${state.upstream}: pull first`
  if (state.behind) return `${state.branch} is behind ${state.upstream}: pull first`
  if (!state.ahead) return `${state.branch} has nothing to push`
  return undefined
}

export async function pull(git: Git, root: string): Promise<PullResult> {
  try {
    const moved = await lib.fastForwardUpstream(git, undefined, async (standing) =>
      lib.mergeUpstream(git, await lib.conflictsPredicted(root, standing.remote), standing),
    )
    return {
      ok: true,
      from: moved.before.slice(0, 7),
      to: moved.after.slice(0, 7),
      commits: moved.behind,
      ...('restore' in moved ? { merged: true as const, restore: moved.restore as string } : {}),
    }
  } catch (error) {
    if (error instanceof lib.Refusal) return { ok: false, refused: error.message }
    throw error
  }
}

export async function push(git: Git, root: string, context: Context): Promise<PushResult> {
  const state = await stateOf(git, root, context)
  const refused = pushRefusal(state)
  if (refused) return { ok: false, refused }
  const upstream = (await upstreamOf(git, state.branch!))!
  try {
    await git('push', upstream.remote, `HEAD:refs/heads/${upstream.branch}`)
  } catch (error) {
    return {
      ok: false,
      refused: `${(error as Error).message}. Nothing was forced; pull, then push again`,
    }
  }
  return { ok: true, pushed: `${upstream.remote}/${upstream.branch}` }
}

export async function openPr(
  git: Git,
  root: string,
  context: Context,
  run: Run = (file, args, options) => lib.exec(file, args, options),
): Promise<PrResult> {
  const state = await stateOf(git, root, context)
  if (!state.branch)
    return { ok: false, refused: 'The checkout is on a detached HEAD: check out a branch first' }
  if (!state.repo)
    return { ok: false, refused: 'origin is not a GitHub repository: open the PR by hand' }
  if (!state.base)
    return {
      ok: false,
      refused: 'origin has no default branch: run git remote set-head origin --auto',
    }
  if (state.base === state.branch)
    return {
      ok: false,
      refused: `${state.branch} is the PR's base: switch to a branch of its own, then open the PR`,
    }
  if (state.protected)
    return {
      ok: false,
      refused: `${state.branch} is protected: open the PR from a branch of its own`,
    }
  if (state.dirty)
    return {
      ok: false,
      refused: 'The checkout has uncommitted changes: commit or discard them, then open the PR',
    }
  const remote = (await upstreamOf(git, state.branch))?.remote ?? 'origin'
  try {
    await git('push', remote, `HEAD:refs/heads/${state.branch}`)
  } catch (error) {
    return {
      ok: false,
      refused: `Could not push ${state.branch} to ${remote}, so no PR was opened (${(error as Error).message}). Open PRs need push access to ${state.repo}; forks are not supported`,
    }
  }
  const title = lib.quoteMentions(await git('log', '-1', '--format=%s'))
  try {
    const result = await run(
      'gh',
      [
        'pr',
        'create',
        '--repo',
        state.repo,
        '--base',
        state.base,
        '--head',
        state.branch,
        '--title',
        title,
        '--body',
        '',
      ],
      { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000 },
    )
    return { ok: true, url: result.stdout.trim().split('\n').at(-1) ?? '' }
  } catch (error) {
    const { stderr = '' } = error as { stderr?: string }
    return { ok: false, refused: `gh pr create failed: ${stderr.trim() || String(error)}` }
  }
}
