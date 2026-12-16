import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { defineExtension } from '@earendil-works/pi-durable'
import {
  checkArchiveEntries,
  checkManifest,
  checkSha,
  checkTarget,
  badgeOf,
  chooseVersion,
  compatSource,
  levelOf,
  lockPath,
  lockText,
  owns,
  readLock,
  selectUpdates,
  statsSource,
  trustedAuthors,
  validId,
} from './logic.ts'
import type { Catalogue, CatalogueEntry, CatalogueVersion, CompatReport, Lock } from './logic.ts'
import type { InstallResult, Row, ViewOrSetup } from './refs.ts'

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
  stats: Record<string, number>
  compat?: CompatReport | null
}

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
    let stats: Record<string, number> = {}
    try {
      const data = JSON.parse(new TextDecoder().decode(await fetchBytes(statsSource(source), isLocal(source))))
      for (const [id, value] of Object.entries<{ downloads?: number }>(data.extensions ?? {}))
        stats[id] = Number(value?.downloads) || 0
    } catch {
      stats = cached?.stats ?? {}
    }
    // The nightly check writes compat.json; before its first night there is none.
    let compat: CompatReport | null = null
    try {
      const data = JSON.parse(new TextDecoder().decode(await fetchBytes(compatSource(source), isLocal(source))))
      if (data && typeof data.extensions === 'object' && typeof data.release?.tag === 'string') compat = data
    } catch {
      compat = cached?.compat ?? null
    }
    const next: Cache = { source, fetchedAt: new Date().toISOString(), catalogue, stats, compat }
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
  const updates = new Set(selectUpdates(cache.catalogue, lock, level).map((u) => u.id))
  const report = cache.compat ?? null
  const rows: Row[] = cache.catalogue.extensions.map((entry) => {
    const own = lock.extensions[entry.id]
    const offer = chooseVersion(entry, level)
    const compat = report?.extensions[entry.id]
    return {
      entry,
      downloads: cache.stats[entry.id] ?? 0,
      badge: badgeOf(report, entry.id, offer !== null, cache.catalogue.compat.pinned),
      compat: compat
        ? {
            state: compat.state,
            redSince: compat.redSince ?? null,
            issue: compat.issue?.url ?? null,
            hidden: compat.hidden === true,
            note: `https://github.com/ultimate-extensions/marketplace/blob/main/docs/changes/${
              compat.state === 'broken-main' ? report!.main.level : report!.release.level
            }.md`,
          }
        : null,
      offer,
      installed: own ? { version: own.version, pinned: own.pinned, installedAt: own.installedAt } : null,
      update: updates.has(entry.id),
    }
  })
  return { status: 'ok', source: cache.source, fetchedAt: cache.fetchedAt, stale, ultimate: version, level, rows }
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
    checkArchiveEntries(entry.id, names.map((name, i) => ({ name, type: kinds[i]![0]! })))
    const out = join(work, 'out')
    await mkdir(out)
    await run('tar', ['-xzf', archive, '-C', out, '--no-same-owner', '--no-same-permissions'], options)
    // A second look at what is on disk: only the one folder, and no link anywhere in it.
    if ((await readdir(out)).join() !== entry.id) throw new Error(`The archive must hold only the folder ${entry.id}/.`)
    const walk = async (dir: string) => {
      for (const name of await readdir(dir)) {
        const path = join(dir, name)
        const info = await lstat(path)
        if (info.isSymbolicLink()) throw new Error(`The archive holds a link: ${name}`)
        if (info.isDirectory()) await walk(path)
        else if (!info.isFile()) throw new Error(`The archive holds a special file: ${name}`)
      }
    }
    await walk(join(out, entry.id))
    const manifest = await readFile(join(out, entry.id, 'ultimate.json'), 'utf8').catch(() => '')
    checkManifest(manifest, entry.id, version.version)
    return { work, folder: join(out, entry.id), sha }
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
  const target = join(extensionsDir(ctx), entry.id)
  checkTarget(entry.id, builtIns(ctx), lock, existsSync(target))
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

export const userActions = ['install', 'update', 'uninstall', 'pin']
export const pollActions = ['view']

export const actions = {
  async view(args: unknown, ctx: Ctx): Promise<ViewOrSetup> {
    return view(ctx, Boolean((args as { refresh?: boolean } | null)?.refresh))
  },

  install: (args: unknown, ctx: Ctx): Promise<InstallResult> =>
    serial(async () => {
      const id = idOf(args)
      const { entry, version } = await find(ctx, id)
      const lock = readLock(lockPath(ctx.host.userHome))
      if (!(args as { trust?: boolean }).trust && !trustedAuthors(lock).has(entry.repo.split('/')[0]!.toLowerCase()))
        return { status: 'trust', author: entry.author.login }
      await put(ctx, entry, version, undefined, true)
      return { status: 'done', version: version.version }
    }),

  update: (args: unknown, ctx: Ctx) =>
    serial(async () => {
      const id = idOf(args)
      const lock = readLock(lockPath(ctx.host.userHome))
      const own = lock.extensions[id]
      if (!own) throw new Error(`${id} was not installed by the marketplace.`)
      const { entry, version } = await find(ctx, id)
      if (version.version === own.version) throw new Error(`${id} is up to date.`)
      await put(ctx, entry, version, own, false)
      return { version: version.version }
    }),

  uninstall: (args: unknown, ctx: Ctx) =>
    serial(async () => {
      const id = idOf(args)
      const path = lockPath(ctx.host.userHome)
      const lock = readLock(path)
      if (!owns(lock, id)) throw new Error(`${id} was not installed by the marketplace.`)
      await rm(join(extensionsDir(ctx), id), { recursive: true, force: true })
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
