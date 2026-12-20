import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { defineExtension } from '@earendil-works/pi-durable'
import {
  checkArchiveEntries,
  archiveFolder,
  checkManifest,
  checkSha,
  checkTarget,
  badgeOf,
  blockOf,
  blockedSource,
  readCountSetting,
  settingsPath,
  writeCountSetting,
  chooseVersion,
  compatSource,
  readCompat,
  levelOf,
  lockPath,
  lockFolder,
  lockText,
  owns,
  readLock,
  remotesName,
  selectUpdates,
  statsSource,
  trustedAuthors,
  validId,
} from './logic.ts'
import type { BlockEntry, Catalogue, CatalogueEntry, CatalogueVersion, CompatReport, Lock } from './logic.ts'
import type { InstallResult, Row, UpdateResult, ViewOrSetup } from './refs.ts'

/**
 * Browse the community catalogue and install, update, uninstall and pin extensions. Installing runs third-party code
 * with the user's full rights, so every change is a `userAction`: only the UI calls it, never an agent. A download must
 * match the catalogue's sha256, unpack safely and hold exactly its own folder before it moves into place.
 */
export default defineExtension({ name: 'marketplace' })

type Ctx = { host: { ultimateRoot: string; userHome: string; home: string } }

const DEFAULT_CATALOGUE = 'https://ultimate-extensions.pages.dev/catalogue/v1.json'
const MAX_BYTES = 20 * 1024 * 1024
const run = promisify(execFile)

const isLocal = (source: string) => source.startsWith('file:') || source.startsWith('/')
const localPath = (source: string) => (source.startsWith('file:') ? new URL(source).pathname : source)

async function sourceOf(ctx: Ctx): Promise<string> {
  try {
    const settings = JSON.parse(await readFile(join(ctx.host.userHome, '.ultimate/settings.json'), 'utf8'))
    const value = settings?.marketplace?.catalogue
    if (typeof value === 'string' && value.trim()) return value.trim()
  } catch {}
  return DEFAULT_CATALOGUE
}

async function fetchBytes(source: string, local: boolean, signal?: AbortSignal): Promise<Uint8Array> {
  if (isLocal(source)) {
    if (!local) throw new Error('A remote catalogue cannot point at a local file.')
    return new Uint8Array(await readFile(localPath(source)))
  }
  if (!source.startsWith('https://') && !(local && source.startsWith('http://')))
    throw new Error(`Only https downloads are allowed: ${source}`)
  const response = await fetch(source, { signal: signal ?? AbortSignal.timeout(25_000), redirect: 'follow' })
  if (!response.ok) throw new Error(`${source} answered ${response.status}.`)
  const length = Number(response.headers.get('content-length') ?? 0)
  if (length > MAX_BYTES) throw new Error('The download is over 20 MB.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > MAX_BYTES) throw new Error('The download is over 20 MB.')
  return bytes
}

const cachePath = (ctx: Ctx) => join(ctx.host.home, 'marketplace', 'cache.json')

type Cache = {
  source: string
  fetchedAt: string
  catalogue: Catalogue
  stats: Record<string, Stat>
  compat?: CompatReport | null
  blocked?: BlockEntry[]
}
type Stat = { downloads: number; installs: number | null; installs30d: number | null }

/** An older cache held a bare download count per id. */
const statOf = (cache: Cache, id: string): Stat => {
  const value = cache.stats[id] as Stat | number | undefined
  if (typeof value === 'number') return { downloads: value, installs: null, installs30d: null }
  return value ?? { downloads: 0, installs: null, installs30d: null }
}
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

async function load(ctx: Ctx, refresh: boolean): Promise<{ cache: Cache; stale: string | null }> {
  const source = await sourceOf(ctx)
  let cached: Cache | null = null
  try {
    cached = JSON.parse(await readFile(cachePath(ctx), 'utf8')) as Cache
    if (cached.source !== source) cached = null
  } catch {}
  if (cached && !refresh && Date.now() - Date.parse(cached.fetchedAt) < 10 * 60_000) return { cache: cached, stale: null }
  try {
    const catalogue = JSON.parse(new TextDecoder().decode(await fetchBytes(source, isLocal(source)))) as Catalogue
    if (catalogue.schema !== 1 || !Array.isArray(catalogue.extensions)) throw new Error('Not a version 1 catalogue.')
    let stats: Record<string, Stat> = {}
    try {
      const data = JSON.parse(new TextDecoder().decode(await fetchBytes(statsSource(source), isLocal(source))))
      for (const [id, value] of Object.entries<{ downloads?: number; installs?: number; installs30d?: number }>(data.extensions ?? {}))
        stats[id] = { downloads: Number(value?.downloads) || 0, installs: count(value?.installs), installs30d: count(value?.installs30d) }
    } catch {
      stats = cached?.stats ?? {}
    }
    // The crawler leaves blocked releases out of the catalogue and lists them here; missing means none.
    let blocked: BlockEntry[] = []
    try {
      const data = JSON.parse(new TextDecoder().decode(await fetchBytes(blockedSource(source), isLocal(source))))
      if (Array.isArray(data?.blocked)) blocked = data.blocked
    } catch {
      blocked = cached?.blocked ?? []
    }
    // The compatibility check writes compat.json; before its first run there is none.
    let compat: CompatReport | null = null
    try {
      const data = JSON.parse(new TextDecoder().decode(await fetchBytes(compatSource(source), isLocal(source))))
      if (data && typeof data.extensions === 'object' && typeof data.release?.tag === 'string') compat = data
    } catch {
      compat = cached?.compat ?? null
    }
    const next: Cache = { source, fetchedAt: new Date().toISOString(), catalogue, stats, compat, blocked }
    await mkdir(join(ctx.host.home, 'marketplace'), { recursive: true })
    await writeFile(cachePath(ctx), JSON.stringify(next))
    return { cache: next, stale: null }
  } catch (error) {
    if (cached) return { cache: cached, stale: (error as Error).message.slice(0, 200) }
    throw error
  }
}

const builtIns = (ctx: Ctx) => {
  const dir = join(ctx.host.ultimateRoot, 'extensions')
  return new Set(
    existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [],
  )
}

function ultimateVersion(ctx: Ctx): string {
  const text = readFileSync(join(ctx.host.ultimateRoot, 'package.json'), 'utf8')
  return String(JSON.parse(text).version)
}

const extensionsDir = (ctx: Ctx) => join(ctx.host.userHome, '.ultimate', 'extensions')
const tempRoot = (ctx: Ctx) => join(ctx.host.userHome, '.ultimate', '.marketplace-tmp')

// One change at a time: the lock file is read, changed and written back.
let queue: Promise<unknown> = Promise.resolve()
const serial = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work)
  queue = next.catch(() => {})
  return next
}

const idOf = (args: unknown) => {
  const id = (args as { id?: unknown } | null)?.id
  if (!validId(id)) throw new Error('Expected { id }.')
  return id
}

async function view(ctx: Ctx, refresh: boolean): Promise<ViewOrSetup> {
  let loaded
  try {
    loaded = await load(ctx, refresh)
  } catch (error) {
    return { status: 'setup', reason: `The catalogue could not be read: ${(error as Error).message}` }
  }
  const { cache, stale } = loaded
  const version = ultimateVersion(ctx)
  const level = levelOf(version, cache.catalogue.compat)
  const lock = readLock(lockPath(ctx.host.userHome))
  const blocked = cache.blocked ?? []
  const updates = new Set(selectUpdates(cache.catalogue, lock, level, blocked).map((u) => u.id))
  const report = cache.compat ? readCompat(cache.compat) : null
  const rows: Row[] = cache.catalogue.extensions.map((entry) => {
    const own = lock.extensions[entry.id]
    const offer = chooseVersion(entry, level)
    const compat = report?.extensions[entry.id]
    return {
      entry,
      downloads: statOf(cache, entry.id).downloads,
      installs: statOf(cache, entry.id).installs,
      installs30d: statOf(cache, entry.id).installs30d,
      blocked: blockOf(blocked, entry.id, entry.repo) ?? (own ? blockOf(blocked, entry.id, own.source) : null),
      badge: badgeOf(report, entry.id, offer !== null, cache.catalogue.compat.pinned),
      compat: compat
        ? {
            state: compat.state,
            redSince: compat.redSince ?? null,
            issue: compat.issue?.url ?? null,
            hidden: compat.hidden === true,
            note: `https://github.com/ultimate-extensions/marketplace/blob/main/docs/changes/${report!.release.level}.md`,
          }
        : null,
      offer,
      installed: own ? { version: own.version, pinned: own.pinned, installedAt: own.installedAt } : null,
      update: updates.has(entry.id),
    }
  })
  // The crawler drops blocked extensions, so an installed one would vanish: keep a row for it.
  const listed = new Set(rows.map((row) => row.entry.id))
  for (const [id, own] of Object.entries(lock.extensions)) {
    const hit = listed.has(id) ? null : blockOf(blocked, id, own.source)
    if (!hit) continue
    const stat = statOf(cache, id)
    rows.push({
      entry: {
        id,
        name: id,
        description: hit.note,
        category: 'blocked',
        author: { login: own.source.split('/')[0]! },
        repo: own.source,
        latest: own.version,
        versions: [],
      },
      downloads: stat.downloads,
      installs: stat.installs,
      installs30d: stat.installs30d,
      blocked: hit,
      badge: { label: 'Blocked', tone: 'danger', state: 'unchecked' },
      compat: null,
      offer: null,
      installed: { version: own.version, pinned: own.pinned, installedAt: own.installedAt },
      update: false,
    })
  }
  return {
    status: 'ok',
    source: cache.source,
    fetchedAt: cache.fetchedAt,
    stale,
    ultimate: version,
    level,
    rows,
    countInstalls: readCountSetting(settingsPath(ctx.host.userHome)),
  }
}

/** Download, verify and unpack one version into a fresh temp folder; returns the folder that holds `<id>/`. */
async function fetchAndUnpack(ctx: Ctx, entry: CatalogueEntry, version: CatalogueVersion, local: boolean) {
  const bytes = await fetchBytes(version.url, local)
  const sha = checkSha(bytes, version.sha256)
  await mkdir(tempRoot(ctx), { recursive: true })
  const work = await mkdtemp(join(tempRoot(ctx), 'job-'))
  try {
    const archive = join(work, 'archive.tar.gz')
    await writeFile(archive, bytes)
    const options = { maxBuffer: 8 * 1024 * 1024 }
    const names = (await run('tar', ['-tzf', archive], options)).stdout.split('\n').filter(Boolean)
    const kinds = (await run('tar', ['-tvzf', archive], options)).stdout.split('\n').filter(Boolean)
    if (names.length !== kinds.length) throw new Error('The archive has an odd file name.')
    // The archive holds the author's folder name; a later id clash installs it under the catalogue id (`<owner>-<id>`).
    const folder = archiveFolder(entry)
    checkArchiveEntries(folder, names.map((name, i) => ({ name, type: kinds[i]![0]! })))
    const out = join(work, 'out')
    await mkdir(out)
    await run('tar', ['-xzf', archive, '-C', out, '--no-same-owner', '--no-same-permissions'], options)
    // A second look at what is on disk: only the one folder, and no link anywhere in it.
    if ((await readdir(out)).join() !== folder) throw new Error(`The archive must hold only the folder ${folder}/.`)
    const walk = async (dir: string) => {
      for (const name of await readdir(dir)) {
        const path = join(dir, name)
        const info = await lstat(path)
        if (info.isSymbolicLink()) throw new Error(`The archive holds a link: ${name}`)
        if (info.isDirectory()) await walk(path)
        else if (!info.isFile()) throw new Error(`The archive holds a special file: ${name}`)
      }
    }
    await walk(join(out, folder))
    const manifest = await readFile(join(out, folder, 'ultimate.json'), 'utf8').catch(() => '')
    checkManifest(manifest, folder, version.version, entry.inferred === true)
    return { work, folder: join(out, folder), sha }
  } catch (error) {
    await rm(work, { recursive: true, force: true })
    throw error
  }
}

async function put(ctx: Ctx, entry: CatalogueEntry, version: CatalogueVersion, previous: Lock['extensions'][string] | undefined, installing: boolean) {
  const { cache } = await load(ctx, false)
  const local = isLocal(cache.source)
  const path = lockPath(ctx.host.userHome)
  const lock = readLock(path)
  // Ultimate loads an extension only from a folder with its own name, so a clash (`<owner>-<id>`) installs into `<id>/`.
  const target = join(extensionsDir(ctx), archiveFolder(entry))
  checkTarget(entry.id, builtIns(ctx), lock, existsSync(target), archiveFolder(entry))
  if (installing && owns(lock, entry.id) && existsSync(target)) throw new Error(`${entry.id} is already installed.`)
  const unpacked = await fetchAndUnpack(ctx, entry, version, local)
  const old = join(unpacked.work, 'old')
  let moved = false
  try {
    await mkdir(extensionsDir(ctx), { recursive: true })
    // Keep the old folder until the new one is in place.
    if (existsSync(target)) {
      await rename(target, old)
      moved = true
    }
    await rename(unpacked.folder, target)
    lock.extensions[entry.id] = {
      version: version.version,
      sha256: unpacked.sha,
      source: entry.repo,
      tag: version.tag,
      installedAt: new Date().toISOString(),
      pinned: previous?.pinned ?? false,
      ...(entry.folder ? { folder: entry.folder } : {}),
    }
    await writeFile(`${path}.tmp`, lockText(lock))
    await rename(`${path}.tmp`, path)
  } catch (error) {
    if (moved && !existsSync(target)) await rename(old, target).catch(() => {})
    else if (moved) {
      await rm(target, { recursive: true, force: true })
      await rename(old, target).catch(() => {})
    }
    throw error
  } finally {
    await rm(unpacked.work, { recursive: true, force: true })
  }
}

const find = async (ctx: Ctx, id: string) => {
  const { cache } = await load(ctx, false)
  const entry = cache.catalogue.extensions.find((e) => e.id === id)
  if (!entry) throw new Error(`${id} is not in the catalogue.`)
  const version = chooseVersion(entry, levelOf(ultimateVersion(ctx), cache.catalogue.compat))
  if (!version) throw new Error(`${entry.name} does not work with your Ultimate.`)
  return { entry, version }
}

/** Refuse a blocked id. The repo comes from the catalogue entry or the lock, whichever the Market knows. */
async function refuseBlocked(ctx: Ctx, id: string) {
  const { cache } = await load(ctx, false)
  const repo = cache.catalogue.extensions.find((e) => e.id === id)?.repo ?? readLock(lockPath(ctx.host.userHome)).extensions[id]?.source ?? ''
  const hit = blockOf(cache.blocked ?? [], id, repo)
  if (hit) throw new Error(`${id} is blocked: ${hit.reason}. It cannot be installed.`)
}

/** All git remote URLs of the Ultimate checkout. No git or an error gives an empty list, so the Market asks. */
async function remoteUrls(ctx: Ctx): Promise<string[]> {
  try {
    const { stdout } = await run('git', ['-C', ctx.host.ultimateRoot, 'remote', '-v'], { timeout: 5_000 })
    return stdout
      .split('\n')
      .map((line) => line.split(/\s+/)[1] ?? '')
      .filter(Boolean)
  } catch {
    return []
  }
}

/** The fork to confirm: the offered version's fork, else the entry's. Null when none, the user said yes, or a remote names it. */
async function forkToConfirm(ctx: Ctx, args: unknown, entry: CatalogueEntry, version: CatalogueVersion): Promise<string | null> {
  const fork = version.fork ?? entry.fork
  if (!fork || (args as { forkOk?: boolean } | null)?.forkOk === true) return null
  return remotesName(await remoteUrls(ctx), fork) ? null : fork
}

/** Save the user's answer when given. Returns false when the setting is still unset and nobody answered. */
function settleConsent(ctx: Ctx, args: unknown): boolean {
  const path = settingsPath(ctx.host.userHome)
  const given = (args as { count?: unknown } | null)?.count
  if (typeof given === 'boolean') writeCountSetting(path, given)
  return typeof given === 'boolean' || readCountSetting(path) !== null
}

const PING_URL = 'https://ultimate-extensions-installs.maros-pekarik.workers.dev/ping'

async function installId(ctx: Ctx): Promise<string> {
  const path = join(ctx.host.userHome, '.ultimate', 'marketplace-install-id')
  try {
    const text = (await readFile(path, 'utf8')).trim()
    if (/^[0-9a-f-]{36}$/.test(text)) return text
  } catch {}
  const id = randomUUID()
  await mkdir(join(ctx.host.userHome, '.ultimate'), { recursive: true })
  await writeFile(path, `${id}\n`)
  return id
}

/** One ping after a good install or update, only when the user said yes. Never blocks or fails the install. */
function ping(ctx: Ctx, id: string, version: string, event: 'install' | 'update') {
  void (async () => {
    try {
      const path = settingsPath(ctx.host.userHome)
      if (readCountSetting(path) !== true) return
      let url = PING_URL
      try {
        const custom = JSON.parse(await readFile(path, 'utf8'))?.marketplace?.installsUrl
        if (typeof custom === 'string' && custom.trim()) url = custom.trim()
      } catch {}
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, version, install: await installId(ctx), event }),
        signal: AbortSignal.timeout(5_000),
      })
    } catch {}
  })()
}

export const userActions = ['install', 'update', 'uninstall', 'pin', 'setCount']
export const pollActions = ['view']

export const actions = {
  async view(args: unknown, ctx: Ctx): Promise<ViewOrSetup> {
    return view(ctx, Boolean((args as { refresh?: boolean } | null)?.refresh))
  },

  install: (args: unknown, ctx: Ctx): Promise<InstallResult> =>
    serial(async () => {
      const id = idOf(args)
      await refuseBlocked(ctx, id)
      const { entry, version } = await find(ctx, id)
      const fork = await forkToConfirm(ctx, args, entry, version)
      if (fork) return { status: 'fork', fork }
      if (!settleConsent(ctx, args)) return { status: 'consent' }
      const lock = readLock(lockPath(ctx.host.userHome))
      if (!(args as { trust?: boolean }).trust && !trustedAuthors(lock).has(entry.repo.split('/')[0]!.toLowerCase()))
        return { status: 'trust', author: entry.author.login }
      await put(ctx, entry, version, undefined, true)
      ping(ctx, id, version.version, 'install')
      return { status: 'done', version: version.version }
    }),

  update: (args: unknown, ctx: Ctx): Promise<UpdateResult> =>
    serial(async () => {
      const id = idOf(args)
      await refuseBlocked(ctx, id)
      const lock = readLock(lockPath(ctx.host.userHome))
      const own = lock.extensions[id]
      if (!own) throw new Error(`${id} was not installed by the marketplace.`)
      const { entry, version } = await find(ctx, id)
      if (version.version === own.version) throw new Error(`${id} is up to date.`)
      const fork = await forkToConfirm(ctx, args, entry, version)
      if (fork) return { status: 'fork', fork }
      if (!settleConsent(ctx, args)) return { status: 'consent' }
      await put(ctx, entry, version, own, false)
      ping(ctx, id, version.version, 'update')
      return { status: 'done', version: version.version }
    }),

  setCount: (args: unknown, ctx: Ctx) =>
    serial(async () => {
      const count = (args as { count?: unknown } | null)?.count
      if (typeof count !== 'boolean') throw new Error('Expected { count }.')
      writeCountSetting(settingsPath(ctx.host.userHome), count)
      return null
    }),

  uninstall: (args: unknown, ctx: Ctx) =>
    serial(async () => {
      const id = idOf(args)
      const path = lockPath(ctx.host.userHome)
      const lock = readLock(path)
      if (!owns(lock, id)) throw new Error(`${id} was not installed by the marketplace.`)
      await rm(join(extensionsDir(ctx), lockFolder(lock, id)), { recursive: true, force: true })
      delete lock.extensions[id]
      await writeFile(`${path}.tmp`, lockText(lock))
      await rename(`${path}.tmp`, path)
      return null
    }),

  pin: (args: unknown, ctx: Ctx) =>
    serial(async () => {
      const id = idOf(args)
      const path = lockPath(ctx.host.userHome)
      const lock = readLock(path)
      if (!owns(lock, id)) throw new Error(`${id} was not installed by the marketplace.`)
      lock.extensions[id]!.pinned = Boolean((args as { pinned?: boolean }).pinned)
      await writeFile(`${path}.tmp`, lockText(lock))
      await rename(`${path}.tmp`, path)
      return null
    }),
}
