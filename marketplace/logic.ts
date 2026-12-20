/** Pure logic of the marketplace: ranges, levels, the lock file, update choice and archive checks. No app imports. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type CatalogueVersion = {
  version: string
  tag: string
  sdk: string
  url: string
  sha256: string
  size?: number
  publishedAt?: string
  /** "owner/repo" of an Ultimate fork this version was built for. It was not type-checked. */
  fork?: string
}

export type CatalogueEntry = {
  id: string
  name: string
  description: string
  category: string
  author: { login: string; url?: string }
  repo: string
  path?: string
  /** The folder name inside the archive when it differs from `id` (a later id clash lists as `<owner>-<id>`). */
  folder?: string
  /** The repo has no ultimate.json: the registry inferred the manifest, and the permissions are detected from the code. */
  inferred?: boolean
  license?: string
  requires?: string[]
  permissions?: string[]
  screenshots?: string[]
  readme?: string
  createdAt?: string
  updatedAt?: string
  /** "owner/repo" of an Ultimate fork the extension was built for. */
  fork?: string
  latest: string
  versions: CatalogueVersion[]
}

/** True when any git remote URL names the fork repo ("owner/repo"). Handles https and ssh URLs, with or without .git. */
export function remotesName(remoteUrls: string[], fork: string): boolean {
  const want = fork.trim().replace(/\.git$/i, '').toLowerCase()
  if (!want) return false
  return remoteUrls.some((url) => {
    const match = /github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/i.exec(url.trim())
    return match?.[1]?.toLowerCase() === want
  })
}

export type Compat = { levels: { level: number; from: string }[]; pinned?: string }
export type Catalogue = { schema: number; generatedAt: string; compat: Compat; extensions: CatalogueEntry[] }

/** The compatibility check's result per extension (`compat.json` beside the catalogue). It checks the latest Ultimate release only. */
export type CompatState = 'works' | 'broken-release'
export type CompatEntry = {
  version: string
  state: CompatState
  redSince?: string | null
  hidden?: boolean
  issue?: { url: string } | null
  release?: { ok: boolean; output?: string }
}
export type CompatReport = {
  generatedAt: string
  release: { tag: string; level: number }
  extensions: Record<string, CompatEntry>
}

/** What a row shows about compatibility: one short label and its tone. */
export type Badge = { label: string; tone: 'success' | 'warning' | 'danger'; state: CompatState | 'unchecked' }

/** `v2026.12.1` → `2026.12`. */
export const shortTag = (tag: string) => tag.replace(/^v/, '').split('.').slice(0, 2).join('.')

/** An older compat.json can say `broken-main`: that version worked on the release, so it reads as `works`. */
export function readCompat(data: CompatReport): CompatReport {
  for (const entry of Object.values(data.extensions ?? {})) if ((entry.state as string) === 'broken-main') entry.state = 'works'
  return data
}

/** The badge for one extension: the checked state when there is one, else whether a version fits this Ultimate. */
export function badgeOf(report: CompatReport | null, id: string, fits: boolean, pinned?: string): Badge {
  const entry = report?.extensions[id]
  const release = report ? shortTag(report.release.tag) : pinned ? shortTag(pinned) : ''
  if (entry?.state === 'broken-release') return { label: 'Broken on latest', tone: 'danger', state: entry.state }
  if (entry?.state === 'works') return { label: `Works with ${release}`, tone: 'success', state: entry.state }
  return fits
    ? { label: release ? `Works with ${release}` : 'Compatible', tone: 'success', state: 'unchecked' }
    : { label: 'Not compatible', tone: 'warning', state: 'unchecked' }
}

export type LockEntry = {
  version: string
  sha256: string
  source: string
  tag: string
  installedAt: string
  pinned: boolean
  /** The folder in ~/.ultimate/extensions when it differs from the lock key (a later id clash, `<owner>-<id>`). */
  folder?: string
}
export type Lock = { version: 1; extensions: Record<string, LockEntry> }

// ── Versions and ranges ──

/** `X.Y.Z` or a tag such as `v2026.12.1` as numbers; null when it is neither. */
export function parseVersion(text: string): number[] | null {
  const match = /^v?(\d+(?:\.\d+)*)$/.exec(text.trim())
  return match ? match[1]!.split('.').map(Number) : null
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new Error(`Not a version: ${!left ? a : b}`)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff) return Math.sign(diff)
  }
  return 0
}

/** True when `level` satisfies the range: comparators split by spaces (`>=N`, `>N`, `<=N`, `<N`, `=N`) or `*`. */
export function satisfies(level: number, range: string): boolean {
  const parts = range.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return false
  return parts.every((part) => {
    if (part === '*') return true
    const match = /^(>=|<=|>|<|=)(\d+)$/.exec(part)
    if (!match) return false
    const n = Number(match[2])
    switch (match[1]) {
      case '>=':
        return level >= n
      case '>':
        return level > n
      case '<=':
        return level <= n
      case '<':
        return level < n
      default:
        return level === n
    }
  })
}

/** The API level of an Ultimate package version: the highest level whose `from` tag is at or before its tag. 0 below all. */
export function levelOf(ultimateVersion: string, compat: Compat): number {
  const tag = `v${ultimateVersion.replace(/^v/, '')}`
  let level = 0
  for (const entry of compat.levels)
    if (compareVersions(entry.from, tag) <= 0 && entry.level > level) level = entry.level
  return level
}

/** The newest version whose sdk range holds the level, or null. `versions` order is not trusted. */
export function chooseVersion(entry: CatalogueEntry, level: number): CatalogueVersion | null {
  let best: CatalogueVersion | null = null
  for (const version of entry.versions) {
    if (!parseVersion(version.version) || !satisfies(level, version.sdk)) continue
    if (!best || compareVersions(version.version, best.version) > 0) best = version
  }
  return best
}

// ── The lock file ──

export function readLock(path: string): Lock {
  if (!existsSync(path)) return { version: 1, extensions: {} }
  const data = JSON.parse(readFileSync(path, 'utf8')) as Partial<Lock>
  if (data.version !== 1 || typeof data.extensions !== 'object' || !data.extensions)
    throw new Error(`${path} is not a version 1 lock file.`)
  return { version: 1, extensions: data.extensions }
}

export const lockText = (lock: Lock) => `${JSON.stringify(lock, null, 2)}\n`

/** One entry after the other: the lock owns an id only when it has an entry. */
export const owns = (lock: Lock, id: string) => Object.hasOwn(lock.extensions, id)

export type UpdateInfo = { id: string; from: string; to: CatalogueVersion }

/** Installed, unpinned, not blocked ids with a newer compatible version in the catalogue. */
export function selectUpdates(catalogue: Catalogue, lock: Lock, level: number, blocked: BlockEntry[] = []): UpdateInfo[] {
  const updates: UpdateInfo[] = []
  for (const entry of catalogue.extensions) {
    const installed = lock.extensions[entry.id]
    if (!installed || installed.pinned) continue
    if (blockOf(blocked, entry.id, entry.repo) || blockOf(blocked, entry.id, installed.source)) continue
    const offer = chooseVersion(entry, level)
    if (offer && compareVersions(offer.version, installed.version) > 0)
      updates.push({ id: entry.id, from: installed.version, to: offer })
  }
  return updates
}

// ── Install rules ──

export const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export function checkSha(bytes: Uint8Array, expected: string) {
  const actual = sha256Of(bytes)
  if (actual !== expected.toLowerCase())
    throw new Error(`The download does not match the catalogue (sha256 ${actual.slice(0, 12)}… instead of ${expected.slice(0, 12)}…). Nothing was installed.`)
  return actual
}

export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(id)

/** The folder a lock entry lives in. */
export const lockFolder = (lock: Lock, id: string) => lock.extensions[id]?.folder ?? id

/** The lock key that owns a folder, or null. */
export const ownerOfFolder = (lock: Lock, folder: string) =>
  Object.keys(lock.extensions).find((key) => lockFolder(lock, key) === folder) ?? null

/** Refuse built-in names and folders that another entry or a person owns. `folderExists` is read from disk by the caller.
 * `id` is the catalogue id (the lock key); `folder` is where it installs (Ultimate loads an extension only from a folder with its own name). */
export function checkTarget(id: string, builtIns: ReadonlySet<string>, lock: Lock, folderExists: boolean, folder = id) {
  if (!validId(id) || !validId(folder)) throw new Error(`"${String(id)}" is not a valid extension id.`)
  if (builtIns.has(folder)) throw new Error(`"${folder}" is a built-in Ultimate extension and cannot be replaced.`)
  const holder = ownerOfFolder(lock, folder)
  if (holder && holder !== id)
    throw new Error(`~/.ultimate/extensions/${folder} holds ${holder}, another extension with the same name. Uninstall it first.`)
  if (folderExists && !holder)
    throw new Error(`~/.ultimate/extensions/${folder} already exists and was not installed by the marketplace. Move it away first.`)
}

/** Archive entry names and kinds (the first letter of tar's mode column). Throws on anything unsafe. */
export function checkArchiveEntries(id: string, entries: { name: string; type: string }[]) {
  if (!entries.length) throw new Error('The archive is empty.')
  for (const { name, type } of entries) {
    if (type !== '-' && type !== 'd') throw new Error(`The archive holds a link or special file: ${name}`)
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.includes('\\') || name.includes('\0'))
      throw new Error(`The archive holds an absolute or odd path: ${name}`)
    const parts = name.split('/')
    if (parts.includes('..')) throw new Error(`The archive holds a path with "..": ${name}`)
    const clean = parts.filter((part) => part && part !== '.')
    if (clean[0] !== id) throw new Error(`The archive must hold only the folder ${id}/, found: ${name}`)
  }
}

/** The folder name inside an entry's archive. */
export const archiveFolder = (entry: Pick<CatalogueEntry, 'id' | 'folder'>) => entry.folder ?? entry.id

/** The manifest of an unpacked folder must name the id and version the catalogue promised. `id` is the archive folder.
 * A missing manifest is fine only when the catalogue says the registry inferred it. */
export function checkManifest(text: string, id: string, version: string, inferred = false) {
  if (!text && inferred) return
  let manifest: { id?: unknown; version?: unknown }
  try {
    manifest = JSON.parse(text)
  } catch {
    throw new Error('ultimate.json is missing or is not valid JSON.')
  }
  if (manifest.id !== id) throw new Error(`ultimate.json names the id "${String(manifest.id)}", not "${id}".`)
  if (manifest.version !== version)
    throw new Error(`ultimate.json is version "${String(manifest.version)}", not "${version}".`)
}

/** Where a catalogue's stats live: `<base>/catalogue/v1.json` → `<base>/stats.json`; otherwise beside the file. */
/** `compat.json` sits beside `stats.json`. */
export const compatSource = (source: string) => statsSource(source).replace(/stats\.json$/, 'compat.json')

export const statsSource = (source: string) =>
  /\/catalogue\/[^/]+$/.test(source)
    ? source.replace(/\/catalogue\/[^/]+$/, '/stats.json')
    : source.replace(/[^/]+$/, 'stats.json')

export const trustedAuthors = (lock: Lock) =>
  new Set(Object.values(lock.extensions).map((entry) => entry.source.split('/')[0]!.toLowerCase()))

export const lockPath = (userHome: string) => join(userHome, '.ultimate', 'extensions.lock.json')

/** `blocked.json` sits beside `stats.json`. */
export const blockedSource = (source: string) => statsSource(source).replace(/stats\.json$/, 'blocked.json')

// ── The block list ──

export type BlockEntry = {
  type: 'id' | 'repo' | 'owner'
  value: string
  reason: string
  note: string
  issue?: string
  blockedAt: string
}
export type Blocked = { reason: string; note: string; issue: string | null; blockedAt: string }

/** The first block that matches an id, a repo (`owner/name`) or the repo's owner. Repo and owner ignore case. */
export function blockOf(blocked: BlockEntry[], id: string, repo: string): Blocked | null {
  const lower = repo.toLowerCase()
  const owner = lower.split('/')[0]
  for (const entry of blocked) {
    const value = String(entry.value).toLowerCase()
    const hit =
      (entry.type === 'id' && entry.value === id) ||
      (entry.type === 'repo' && value === lower) ||
      (entry.type === 'owner' && value === owner)
    if (hit) return { reason: entry.reason, note: entry.note, issue: entry.issue ?? null, blockedAt: entry.blockedAt }
  }
  return null
}

// ── The install count setting ──

export const settingsPath = (userHome: string) => join(userHome, '.ultimate', 'settings.json')

/** `marketplace.countInstalls` from a settings file: true, false, or null when missing. */
export function readCountSetting(path: string): boolean | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))?.marketplace?.countInstalls
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

/** Set `marketplace.countInstalls`; keep every other key. The write goes through a temp file and a rename. */
export function writeCountSetting(path: string, count: boolean) {
  let data: Record<string, unknown> = {}
  if (existsSync(path)) {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed
  }
  const market = data.marketplace && typeof data.marketplace === 'object' ? (data.marketplace as Record<string, unknown>) : {}
  data.marketplace = { ...market, countInstalls: count }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(`${path}.tmp`, path)
}
