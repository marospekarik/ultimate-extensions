/** The collab channel: a git repository both people push signed commits to. Fetch, verify, commit and push. */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FOUNDERS, parsePath, parseRecord, remoteKind } from './cards.ts'
import type { Record } from './cards.ts'

export const REMOTE_REF = 'refs/remotes/origin/main'
const REFUSED = /rejected|non-fast-forward|fetch first|failed to update ref|stale info/i

export class Offline extends Error {}

export type Git = (args: string[], options?: { env?: NodeJS.ProcessEnv; input?: string | Buffer; binary?: boolean }) => Promise<string>

export function gitIn(root: string): Git {
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        args,
        {
          cwd: root,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env },
          timeout: 120_000,
          maxBuffer: 64 * 1024 * 1024,
          encoding: options.binary ? 'buffer' : 'utf8',
        },
        (error, stdout, stderr) => {
          if (error) reject(new Error((String(stderr).trim() || error.message).slice(0, 2000)))
          else resolve(options.binary ? (stdout as unknown as Buffer).toString('base64') : String(stdout).replace(/\n$/, ''))
        },
      )
      if (options.input !== undefined) child.stdin?.end(options.input)
    })
}

/** A clone of `url` in `dir`, created on first use; `origin` follows the setting. */
export async function ensureClone(dir: string, url: string): Promise<Git> {
  const git = gitIn(dir)
  const exists = await git(['rev-parse', '--git-dir']).then(() => true, () => false)
  if (!exists) {
    await execGit(['init', '--quiet', '--initial-branch=main', dir])
    await git(['remote', 'add', 'origin', url])
  } else if ((await git(['remote', 'get-url', 'origin'])) !== url) await git(['remote', 'set-url', 'origin', url])
  return git
}
const execGit = (args: string[]) =>
  new Promise<void>((resolve, reject) => execFile('git', args, (error) => (error ? reject(error) : resolve())))

/** `git fetch origin main`. An empty remote (no `main` yet) leaves no ref. Throws `Offline` when it fails. */
export async function fetchMain(git: Git): Promise<void> {
  try {
    const heads = await git(['ls-remote', '--heads', 'origin', 'main'])
    if (heads) await git(['fetch', '--quiet', 'origin', `+refs/heads/main:${REMOTE_REF}`])
  } catch (error) {
    throw new Offline((error as Error).message)
  }
}

export const tipOf = (git: Git, ref: string) => git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => undefined)

export async function listFiles(git: Git, ref: string): Promise<string[]> {
  const out = await git(['ls-tree', '-r', '--name-only', ref])
  return out ? out.split('\n') : []
}
export const readText = (git: Git, ref: string, path: string) => git(['show', `${ref}:${path}`]).catch(() => undefined)
export const readBase64 = (git: Git, ref: string, path: string) => git(['show', `${ref}:${path}`], { binary: true })

// ---------- signers ----------

export type Signer = { principal: string; key: string; line: string }

/** The `founders` file: git allowed-signers lines, `<name> namespaces="git" <type> <key>`. */
export function parseSigners(text: string): Signer[] {
  return text.split(/\r?\n/).flatMap((raw) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return []
    const tokens = line.split(/\s+/)
    const at = tokens.findIndex((t) => /^(ssh-|ecdsa-|sk-)/.test(t))
    return at >= 1 && tokens[at + 1] ? [{ principal: tokens[0]!, line, key: `${tokens[at]} ${tokens[at + 1]}` }] : []
  })
}
export const keyOf = (line: string) => line.trim().split(/\s+/).slice(0, 2).join(' ')

/**
 * The signers whose key is a GitHub signing key of their login. A local channel (tests, previews) has no GitHub
 * account to anchor to, so `github` is `'local'` and every line counts.
 */
export function admitted(signers: Signer[], github: { [login: string]: string[] } | 'local', logins: { [name: string]: string }): Signer[] {
  if (github === 'local') return signers
  return signers.filter((s) => {
    const login = logins[s.principal]
    return login !== undefined && (github[login] ?? []).some((k) => keyOf(k) === s.key)
  })
}

// ---------- verification ----------

export type Verified = { path: string; record?: Record; ok: boolean; why?: string; signer?: string }

/** The commit that first added `path` on `ref`. */
async function addingCommit(git: Git, ref: string, path: string) {
  const out = await git(['log', '--diff-filter=A', '--format=%H', ref, '--', path])
  return out.split('\n').filter(Boolean).at(-1)
}

/** Who signed `sha` with a key in `allowed`, or why it does not count. Its changes must only add files of one card. */
async function signerOf(git: Git, sha: string, card: string, allowed: string): Promise<{ signer?: string; why?: string }> {
  const changes = (await git(['diff-tree', '--no-commit-id', '--root', '-r', '--name-status', sha])).split('\n').filter(Boolean)
  if (!changes.every((l) => l.startsWith('A\t') && parsePath(l.slice(2))?.card === card)) return { why: 'its commit changes more than this card' }
  const sig = await git(['-c', 'gpg.format=ssh', '-c', `gpg.ssh.allowedSignersFile=${allowed}`, 'log', '-1', '--format=%G?%x00%GS', sha]).catch(() => '')
  const [status, principal] = sig.split('\0')
  if (status !== 'G') return { why: status === 'N' ? 'it is not signed' : 'its signature is not from a known key' }
  return { signer: principal }
}

/**
 * Every card file on `ref`, each with whether it counts: added by a commit that adds only files of that card, signed
 * by an admitted key of the person the record names, and unchanged since. Images count when their share's signer
 * signed them. `cache` maps a blob to its verdict, so a tick re-checks only new files.
 */
export async function readCards(git: Git, ref: string, signers: Signer[], cache: Map<string, Verified>): Promise<Verified[]> {
  const files = (await listFiles(git, ref)).filter((f) => parsePath(f))
  const dir = await mkdtemp(join(tmpdir(), 'collab-signers-'))
  try {
    const allowed = join(dir, 'allowed')
    await writeFile(allowed, signers.map((s) => s.line).join('\n') + '\n')
    const blobs = (await git(['ls-tree', '-r', ref, '--', 'cards'])).split('\n').filter(Boolean)
    const blobOf = new Map(blobs.map((l) => [l.split('\t')[1]!, l.split(/\s+/)[2]!]))
    const key = signers.map((s) => s.key).join('|')
    const out: Verified[] = []
    for (const path of files) {
      const named = parsePath(path)!
      const cacheKey = `${path}@${blobOf.get(path)}@${key}`
      const hit = cache.get(cacheKey)
      if (hit) {
        out.push(hit)
        continue
      }
      const verdict = await verify(git, ref, path, named, allowed)
      cache.set(cacheKey, verdict)
      out.push(verdict)
    }
    return out
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function verify(git: Git, ref: string, path: string, named: NonNullable<ReturnType<typeof parsePath>>, allowed: string): Promise<Verified> {
  const record = named.kind === 'image' ? undefined : parseRecord((await readText(git, ref, path)) ?? '')
  if (named.kind !== 'image') {
    if (!record) return { path, ok: false, why: 'not a collab record' }
    if (record.card !== named.card) return { path, record, ok: false, why: 'the card differs from the file name' }
    if ((record.type === 'share' && named.kind !== 'share') || (record.type === 'answer' && named.kind !== 'answer') || (record.type === 'closed' && named.kind !== 'closed'))
      return { path, record, ok: false, why: 'the record differs from the file name' }
  }
  const sha = await addingCommit(git, ref, path)
  if (!sha) return { path, ok: false, why: 'no commit adds it' }
  const { signer, why } = await signerOf(git, sha, named.card, allowed)
  if (why) return { path, ok: false, why, ...(record ? { record } : {}) }
  if ((await git(['rev-parse', `${ref}:${path}`])) !== (await git(['rev-parse', `${sha}:${path}`])))
    return { path, ok: false, why: 'it changed after its signed commit', ...(record ? { record } : {}) }
  if (record && record.by !== signer) return { path, record, ok: false, why: `signed by ${signer}, not ${record.by}` }
  return { path, ok: true, signer: signer!, ...(record ? { record } : {}) }
}

// ---------- writing ----------

export type Plan = { files: { path: string; content: string | Buffer }[]; message: string }
export type Signing = { key: string; name: string; login?: string }

/**
 * One signed commit on top of `origin/main` (or a root commit on an empty channel) from `plan(tip)`, pushed to `main`.
 * A refused push fetches and plans again, up to 3 times. `plan` returns undefined when nothing is left to do. The work
 * tree is never used: the index is a temporary one. A push that fails otherwise throws `Offline`.
 */
export async function commitAndPush(git: Git, signing: Signing, plan: (tip: string | undefined) => Promise<Plan | undefined>): Promise<string | undefined> {
  let last = 'the push was refused'
  for (let attempt = 0; attempt < 3; attempt++) {
    await fetchMain(git)
    const tip = await tipOf(git, REMOTE_REF)
    const wanted = await plan(tip)
    if (!wanted) return undefined
    const dir = await mkdtemp(join(tmpdir(), 'collab-index-'))
    try {
      const env = { GIT_INDEX_FILE: join(dir, 'index') }
      if (tip) await git(['read-tree', tip], { env })
      for (const file of wanted.files) {
        const blob = await git(['hash-object', '-w', '--stdin'], { input: file.content })
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${file.path}`], { env })
      }
      const tree = await git(['write-tree'], { env })
      const email = `${signing.login ?? signing.name}@users.noreply.github.com`
      const sha = await git(
        ['-c', 'gpg.format=ssh', '-c', `user.signingkey=${signing.key}`, 'commit-tree', '-S', tree, ...(tip ? ['-p', tip] : []), '-m', wanted.message],
        { env: { GIT_AUTHOR_NAME: signing.name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: signing.name, GIT_COMMITTER_EMAIL: email } },
      )
      try {
        await git(['push', '--quiet', 'origin', `${sha}:refs/heads/main`])
      } catch (error) {
        last = (error as Error).message
        if (REFUSED.test(last)) continue
        throw new Offline(last)
      }
      await git(['update-ref', REMOTE_REF, sha])
      return sha
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  throw new Error(`The push was refused 3 times: ${last}`)
}

// ---------- the remote's visibility ----------

export type GithubAnswer = { status: number; json?: unknown; limitedUntil?: number }
export type GithubGet = (url: string) => Promise<GithubAnswer>

const limitText = (until: number) => `GitHub's rate limit is used up until ${new Date(until).toTimeString().slice(0, 5)}`
const good = (answer: GithubAnswer) => answer.status === 200 || answer.status === 404

/**
 * Why the channel may not carry cards, or undefined when it may: only a private GitHub repository or a local path.
 * GitHub answers a request for a private repository it does not show this user with 404; anything but a clear
 * "private" refuses.
 */
export async function publicRefusal(url: string, get: GithubGet): Promise<string | undefined> {
  const remote = remoteKind(url)
  if (remote.kind === 'local') return undefined
  if (remote.kind === 'other') return `The channel ${url} is not a GitHub repository or a local path; cards go only to a private GitHub repository`
  const answer: GithubAnswer = await get(`https://api.github.com/repos/${remote.owner}/${remote.repo}`).catch(() => ({ status: 0 }))
  const json = answer.json as { private?: boolean } | undefined
  if (answer.status === 404) return undefined
  if (answer.status === 200 && json?.private === false)
    return `The channel ${remote.owner}/${remote.repo} is public: cards carry private product details, so nothing is pushed. Make the repository private`
  if (answer.status === 200 && json?.private === true) return undefined
  if (answer.limitedUntil) return `${limitText(answer.limitedUntil)}: nothing is pushed to ${remote.owner}/${remote.repo} until it can check that the repository is private`
  return `Could not check that ${remote.owner}/${remote.repo} is private (GitHub answered ${answer.status || 'nothing'}); nothing is pushed until it can`
}

/** `get` that keeps each good answer (200 or 404) for `ttlMs`, and gives the last good one when a call fails. */
export function cachedGet(get: GithubGet, ttlMs: number): GithubGet {
  const kept = new Map<string, { at: number; answer: GithubAnswer }>()
  return async (url) => {
    const last = kept.get(url)
    if (last && Date.now() - last.at < ttlMs) return last.answer
    const answer: GithubAnswer = await get(url).catch(() => ({ status: 0 }))
    if (good(answer)) kept.set(url, { at: Date.now(), answer })
    return good(answer) || !last ? answer : last.answer
  }
}

let token: string | undefined
const ghToken = async () =>
  (token ??= await new Promise<string | undefined>((resolve) =>
    execFile('gh', ['auth', 'token'], { timeout: 10_000 }, (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined)),
  ))

/** GitHub's REST API with the `gh` login's token, uncached: a push checks the repository's visibility right before it. */
export async function githubFresh(url: string): Promise<GithubAnswer> {
  const auth = await ghToken()
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'ultimate-collab', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    signal: AbortSignal.timeout(15_000),
  })
  const limited = (response.status === 403 || response.status === 429) && response.headers.get('x-ratelimit-remaining') === '0'
  return {
    status: response.status,
    ...(response.ok ? { json: await response.json() } : {}),
    ...(limited ? { limitedUntil: Number(response.headers.get('x-ratelimit-reset')) * 1000 } : {}),
  }
}

/** `githubFresh` with each good answer kept for an hour, for the ticks. */
export const githubGet = cachedGet(githubFresh, 60 * 60_000)

export async function githubSigningKeys(login: string, get: GithubGet = githubGet): Promise<string[]> {
  const answer = await get(`https://api.github.com/users/${encodeURIComponent(login)}/ssh_signing_keys`)
  if (answer.limitedUntil) throw new Error(limitText(answer.limitedUntil))
  if (answer.status !== 200) throw new Error(`GitHub answered ${answer.status || 'nothing'}`)
  return ((answer.json ?? []) as { key?: string }[]).flatMap((k) => (typeof k.key === 'string' ? [k.key] : []))
}

export const FOUNDERS_FILE = FOUNDERS
