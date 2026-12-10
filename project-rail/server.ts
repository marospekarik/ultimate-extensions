import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { defineExtension } from '@earendil-works/pi-durable'
import { basename, extname, join } from 'node:path'
import type { RailOp, RailWarm } from './refs.ts'

const OPS: RailOp[] = ['warm-on', 'warm-off', 'compact-off', 'dream', 'dream-sleep', 'disarm']

type Project = {
  name: string
  root?: string
  current: boolean
  running?: { url: string }
}
type Host = {
  userHome: string
  projects(): Promise<Project[]>
  system(): { process: { url: string } }
}

/** Initials of a hyphenated name (`my-app` → `ma`), else its first two letters; a clash takes the next letters. */
export function abbreviations(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const clean = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
    const words = clean.split(' ')
    const flat = clean.replaceAll(' ', '')
    const options = [
      ...(words.length > 1 ? [words[0][0] + words[1][0]] : []),
      ...Array.from({ length: Math.max(flat.length - 1, 1) }, (_, i) => flat.slice(i, i + 2)),
    ]
    const abbr = options.find((option) => !taken.has(option)) ?? flat.slice(0, 1) + taken.size
    taken.add(abbr)
    return abbr.padEnd(2, '·')
  })
}

/** POSTs to the instance as its own UI does; throws with its error when it refuses. */
async function post<T>(url: string, path: string, body: unknown, timeout = 2000): Promise<T> {
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const answer = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(answer.error ?? `${path} answered ${response.status}`)
  return answer
}

const call = async <T>(url: string, extension: string, name: string, args: unknown = null) =>
  (await post<{ result: T }>(url, `/api/extensions/${extension}/actions/${name}`, { args })).result

/** One of the instance's actions, as its own UI calls it; undefined when it does not answer. */
async function action<T>(url: string, extension: string, name: string): Promise<T | undefined> {
  try {
    return await call<T>(url, extension, name)
  } catch {
    // An instance that does not answer, or lacks the extension, is shown without that detail.
    return undefined
  }
}

/** A document of the instance, read through codemode's `read` action as `ultimate.doc` does. */
const doc = <T>(url: string, kind: string, conversation: number) =>
  call<T | null>(url, 'codemode', 'read', { op: 'doc', args: [kind, conversation] })

async function ultimateOf(url: string) {
  const id = (await doc<{ ultimate?: number }>(url, 'ultimate.standing-agents', 1))?.ultimate
  if (id === undefined) throw new Error('This project has no @ultimate')
  return id
}

/** The tokens @ultimate's next request carries; undefined when they cannot be read. */
async function contextTokens(url: string) {
  try {
    return (await doc<{ tokens?: number }>(url, 'conversations.context', await ultimateOf(url)))
      ?.tokens
  } catch {
    // An instance without codemode, or without @ultimate yet, shows no context size.
    return undefined
  }
}

type Board = { messages: { id: number; to: unknown; reply: boolean; state: string }[] }

/** Ids of the questions open on the user in that project, oldest first; undefined when its log cannot be read. */
async function openQuestionIds(url: string) {
  try {
    const board = await doc<Board>(url, 'board', 1)
    return board?.messages
      .filter((m) => m.to === 'user' && m.reply && (m.state === 'sent' || m.state === 'delivered'))
      .map((m) => m.id)
  } catch {
    // An instance whose log cannot be read gets a plain switch.
    return undefined
  }
}

type WarmState = {
  on: boolean
  lastRequest?: number
  nextAt?: number
  last?: { at: number; error?: string }
}

type Chapters = { active: string; number: number }

/** Its active chapter and whether Dream and fall asleep is armed; each undefined when it could not be read. */
async function dreamState(url: string) {
  const [chapters, next] = await Promise.all([
    action<Chapters>(url, 'dream', 'chapters'),
    doc<{ armed?: unknown }>(url, 'dream.next', 1).catch(() => undefined),
  ])
  return { chapters, armed: !!next?.armed }
}

/** Its open questions and its keep-warm state, each absent when it could not be read. */
async function details(url: string) {
  const [status, warm, pause, tokens, dream] = await Promise.all([
    action<{ questions?: { count?: number; newestAt?: number }; busy?: number }>(
      url,
      'status',
      'status',
    ),
    action<WarmState>(url, 'keep-warm', 'state'),
    action<{ paused?: boolean }>(url, 'pause', 'state'),
    contextTokens(url),
    dreamState(url),
  ])
  const open = status?.questions?.count ? await openQuestionIds(url) : []
  const count = status?.questions?.count
  const waitingSince = status?.questions?.newestAt
  const busy = status?.busy
  const failing =
    warm?.last?.error !== undefined &&
    (warm.lastRequest === undefined || warm.last.at >= warm.lastRequest)
  const railWarm: RailWarm | undefined =
    warm && typeof warm.on === 'boolean'
      ? {
          on: warm.on,
          ...(warm.lastRequest === undefined ? {} : { lastRequest: warm.lastRequest }),
          ...(warm.nextAt === undefined ? {} : { nextAt: warm.nextAt }),
          ...(failing ? { error: warm.last!.error } : {}),
        }
      : undefined
  return {
    ...(count === undefined ? {} : { waiting: count }),
    ...(count && waitingSince !== undefined ? { waitingSince } : {}),
    ...(typeof busy === 'number' ? { busy } : {}),
    ...(pause?.paused ? { paused: true } : {}),
    ...(railWarm ? { warm: railWarm } : {}),
    ...(tokens === undefined ? {} : { tokens }),
    ...(dream.armed ? { armed: true } : {}),
    chapters: dream.chapters,
    open,
  }
}

/**
 * The chapter each project was in when the user last had it open, in `~/.ultimate/project-rail.json`: a project that
 * fell asleep since shows a dot until it is opened.
 */
async function seenChapters(userHome: string): Promise<Record<string, string>> {
  return (await readRailFile(userHome)).seen ?? {}
}

type RailFile = {
  seen?: Record<string, string>
  inbox?: Record<string, number[]>
  groups?: Record<string, string[]>
  parents?: Record<string, string>
  icons?: Record<string, string>
  home?: string
}

const BRAND_HUE = 300
/** Name of the block of local projects no group names; a group of the same name cannot be told apart in the rail. */
const OTHER = 'Other'
/** Lightness steps a project cycles through inside its group's hue. */
const SHADES = 4

/**
 * Where a project sits in the user's groups: the group's name and order, its hue (Ultimate's own group keeps brand
 * purple, the others are spread round the wheel in config order) and its place in the group as a shade. Depends only
 * on the config, so a project outside it never recolours another.
 */
function placement(config: unknown) {
  const groups: Record<string, string[]> = Object.fromEntries(
    Object.entries(config && typeof config === 'object' ? config : {}).filter(([, folders]) =>
      Array.isArray(folders),
    ),
  )
  const names = Object.keys(groups)
  const branded = names.find((name) => groups[name].includes('ultimate'))
  const others = names.filter((name) => name !== branded)
  return (folder: string, local: boolean) => {
    const index = names.findIndex((name) => groups[name].includes(folder))
    if (index < 0)
      return names.length && local ? { group: OTHER, groupIndex: names.length } : {}
    const name = names[index]
    const hue =
      name === branded
        ? BRAND_HUE
        : (BRAND_HUE + ((others.indexOf(name) + 1) * 360) / (others.length + 1)) % 360
    return { group: name, groupIndex: index, hue, shade: groups[name].indexOf(folder) % SHADES }
  }
}

/**
 * Marks each child of `parents` (folder → parent folder) with its `parent` and lists it right after that parent, its
 * siblings in the config's order. An entry whose parent is not running, not in the child's group or itself a child is
 * ignored, so a tile never hangs under nothing.
 */
function nested<T extends { folder: string; group?: string }>(tiles: T[], parents: unknown) {
  const map = parents && typeof parents === 'object' ? (parents as Record<string, unknown>) : {}
  const parentOf = (tile: T) => {
    const wanted = map[tile.folder]
    const parent = tiles.find((other) => other.folder === wanted)
    return typeof wanted === 'string' &&
      parent?.group !== undefined &&
      parent.group === tile.group &&
      typeof map[wanted] !== 'string'
      ? wanted
      : undefined
  }
  const children = tiles
    .map((tile) => ({ ...tile, parent: parentOf(tile) }))
    .filter((tile) => tile.parent)
    .toSorted((a, b) => Object.keys(map).indexOf(a.folder) - Object.keys(map).indexOf(b.folder))
  const kids = new Set(children.map((child) => child.folder))
  return tiles
    .filter((tile) => !kids.has(tile.folder))
    .flatMap((tile) => [tile, ...children.filter((child) => child.parent === tile.folder)])
}

async function readRailFile(userHome: string): Promise<RailFile> {
  try {
    return JSON.parse(await readFile(join(userHome, '.ultimate/project-rail.json'), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error(
      `project-rail.json is unreadable, so nothing was written: ${(error as Error).message}`,
    )
  }
}

async function writeRailFile(userHome: string, file: RailFile) {
  const path = join(userHome, '.ultimate/project-rail.json')
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(file, null, 2)}\n`)
  await rename(temp, path)
}

const ICON_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}
const iconCache = new Map<string, { mtime: number; url: string }>()

/** The configured icon file as a data URL (the page's CSP allows `data:` images); undefined when it cannot be read. */
async function iconOf(userHome: string, configured: unknown) {
  if (typeof configured !== 'string') return undefined
  const path = configured.startsWith('~/') ? join(userHome, configured.slice(2)) : configured
  const type = ICON_TYPES[extname(path).toLowerCase()]
  if (!type) return undefined
  try {
    const { mtimeMs } = await stat(path)
    const cached = iconCache.get(path)
    if (cached?.mtime === mtimeMs) return cached.url
    const url = `data:${type};base64,${(await readFile(path)).toString('base64')}`
    iconCache.set(path, { mtime: mtimeMs, url })
    return url
  } catch {
    // A missing icon file leaves the letters.
    return undefined
  }
}

async function ports(userHome: string): Promise<Record<string, { port: number }>> {
  try {
    const registry = JSON.parse(await readFile(join(userHome, '.ultimate/tailscale.json'), 'utf8'))
    return registry.ports ?? {}
  } catch {
    // No registry means Tailscale never ran here: tiles have only loopback URLs.
    return {}
  }
}

/** Projects hosted on other machines: `remotes` in the user settings maps machine → project → URL. */
async function remotes(userHome: string) {
  try {
    const settings = JSON.parse(await readFile(join(userHome, '.ultimate/settings.json'), 'utf8'))
    return Object.entries(
      (settings.remotes ?? {}) as Record<string, Record<string, string>>,
    ).flatMap(([machine, projects]) =>
      Object.entries(projects).map(([name, url]) => ({ machine, name, url })),
    )
  } catch {
    // Unreadable settings mean no remotes are listed.
    return []
  }
}

/** This machine's running projects: a project on another machine belongs to whoever runs it there. */
async function localUrls(host: Host) {
  return new Set([
    host.system().process.url,
    ...(await host.projects()).flatMap((project) => (project.running ? [project.running.url] : [])),
  ])
}

export const actions = {
  /** `{ url, op }`: run one of the ⋯ menu's operations on that local project (see `RailOp`). */
  async manage(args: unknown, { host }: { host: Host }) {
    const { url, op } = (args ?? {}) as { url?: unknown; op?: unknown }
    if (typeof url !== 'string' || !OPS.includes(op as RailOp))
      throw new Error(`Expected { url, op: ${OPS.join(' | ')} }`)
    if (!(await localUrls(host)).has(url))
      throw new Error(`${url} is not a project running on this machine`)
    switch (op as RailOp) {
      case 'warm-on':
        await call(url, 'keep-warm', 'set', { on: true })
        break
      case 'warm-off':
        await call(url, 'keep-warm', 'set', { on: false })
        break
      case 'compact-off':
        await post(url, `/api/conversations/${await ultimateOf(url)}/compact`, {}, 10_000)
        await call(url, 'keep-warm', 'set', { on: false })
        break
      case 'dream':
        await call(url, 'dream', 'start')
        break
      case 'dream-sleep':
        await call(url, 'dream', 'start', { sleep: true })
        break
      case 'disarm':
        await call(url, 'dream', 'disarm')
        break
    }
    return null
  },

  /** `{ message }`: the user opened that question in this project's Inbox; the rail stops redirecting to it. */
  async seen(args: unknown, { host }: { host: Host }) {
    const { message } = (args ?? {}) as { message?: unknown }
    if (typeof message !== 'number' || !Number.isSafeInteger(message))
      throw new Error('Expected { message: number }')
    const current = (await host.projects()).find((project) => project.current)
    if (!current) return null
    const key = current.root ?? current.name
    const file = await readRailFile(host.userHome)
    const inbox = file.inbox ?? {}
    if (inbox[key]?.includes(message)) return null
    inbox[key] = [...(inbox[key] ?? []), message]
    await writeRailFile(host.userHome, { ...file, inbox })
    return null
  },

  async projects(_args: unknown, { host }: { host: Host }) {
    const [all, registry, remote] = await Promise.all([
      host.projects(),
      ports(host.userHome),
      remotes(host.userHome),
    ])
    const here = hostname()
    const hosted = new Set(remote.map((r) => r.name))
    const live = all
      .filter((project) => !hosted.has(project.name))
      .map((project) =>
        project.current ? { ...project, running: { url: host.system().process.url } } : project,
      )
      .filter((project) => project.running)
      .toSorted((a, b) => a.name.localeCompare(b.name))
    const abbr = abbreviations([
      ...live.map((project) => project.name),
      ...remote.map((r) => r.name),
    ])
    const file = await readRailFile(host.userHome)
    const place = placement(file.groups)
    const icon = async (folder: string) => {
      const url = await iconOf(host.userHome, file.icons?.[folder])
      return url ? { icon: url } : {}
    }
    const remoteTiles = remote.map(async (r, i) => ({
      name: r.name,
      folder: r.name,
      abbr: abbr[live.length + i],
      current: false,
      url: r.url,
      machine: r.machine,
      remote: r.machine,
      ...place(r.name, false),
      ...(await icon(r.name)),
      ...(await details(r.url)),
    }))
    const seen = file.seen ?? {}
    const inbox = file.inbox ?? {}
    const before = JSON.stringify({ seen, inbox })
    const tiles = await Promise.all([
      ...live.map(async (project, i) => {
        const url = project.running!.url
        const port = project.root ? registry[project.root]?.port : undefined
        const key = project.root ?? project.name
        const { chapters, open, ...rest } = await details(url)
        const last = seen[key]
        const known = new Set(inbox[key] ?? [])
        if (open) inbox[key] = [...known].filter((id) => open.includes(id))
        const unseen = project.current ? undefined : open?.find((id) => !known.has(id))
        if (chapters && (project.current || last === undefined)) seen[key] = chapters.active
        const fresh = chapters && seen[key] !== chapters.active
        return {
          name: project.name || basename(project.root ?? ''),
          folder: basename(project.root ?? project.name),
          abbr: abbr[i],
          current: project.current,
          url,
          machine: here,
          ...place(basename(project.root ?? project.name), true),
          ...(await icon(basename(project.root ?? project.name))),
          ...(file.home === basename(project.root ?? project.name) ? { home: true } : {}),
          ...(port ? { tailnetPort: port } : {}),
          ...rest,
          ...(unseen === undefined ? {} : { unseen }),
          ...(fresh ? { fresh: { chapter: chapters.active, number: chapters.number } } : {}),
        }
      }),
      ...remoteTiles.map(async (tile) => {
        const { chapters: _, open: __, ...rest } = await tile
        return rest
      }),
    ])
    if (JSON.stringify({ seen, inbox }) !== before)
      await writeRailFile(host.userHome, { ...file, seen, inbox })
    return nested(tiles, file.parents)
  },
}

export const userActions = ['manage', 'seen']

export default function projectRail() {
  return defineExtension({ name: 'project-rail' })
}
