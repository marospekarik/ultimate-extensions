import { execFile } from 'node:child_process'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ActionContext } from '@/../../server/actions.ts'
import { updateSettings, userSettingsPath } from '@/../../lib/settings.ts'
import { personOnly } from './gate.ts'
import { warmAt } from './warm.ts'
import { unreadBrief } from './brief.ts'
import { basename, extname, join } from 'node:path'

const run = promisify(execFile)

type Project = {
  name: string
  root?: string
  current: boolean
  running?: { pid: number; url: string }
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

type Context = { tokens?: number; at?: number }

/** @ultimate's context size and when it last got an answer; undefined when they cannot be read. */
async function contextOf(url: string): Promise<Context | undefined> {
  try {
    return (await doc<Context>(url, 'conversations.context', await ultimateOf(url))) ?? undefined
  } catch {
    // An instance without codemode, or without @ultimate yet, shows no context size.
    return undefined
  }
}

type Pings = { events: { at: string; data: Record<string, unknown> }[] }

/** When keep-warm last renewed that project's cache or @ultimate last answered; undefined when neither can be read. */
async function warmOf(url: string, answeredAt: number | undefined) {
  try {
    const pings = await call<Pings>(url, 'activity', 'page', { kinds: ['keep-warm.ping'], limit: 20 })
    return warmAt(answeredAt, pings.events)
  } catch {
    // An instance without activity or keep-warm shows only its last answer.
    return answeredAt
  }
}

type Board = {
  messages: { id: number; to: unknown; reply: boolean; state: string; at: number }[]
}

/** The questions open on the user in that project, oldest first; undefined when its log cannot be read. */
async function openQuestions(url: string) {
  try {
    const board = await doc<Board>(url, 'board', 1)
    return board?.messages.filter(
      (m) => m.to === 'user' && m.reply && (m.state === 'sent' || m.state === 'delivered'),
    )
  } catch {
    // An instance whose log cannot be read gets a plain switch.
    return undefined
  }
}

/** Its open questions, busy count, pause and context, each absent when it could not be read. */
async function details(url: string, hub = false) {
  const context = contextOf(url)
  const [status, pause, contextRead, warm, brief] = await Promise.all([
    action<{ waiting?: number; busy?: number }>(url, 'status', 'status'),
    action<{ paused?: boolean }>(url, 'pause', 'state'),
    context,
    context.then((read) => warmOf(url, read?.at)),
    hub ? action<unknown>(url, 'hub', 'status').then(unreadBrief) : undefined,
  ])
  const waiting = status?.waiting
  const questions = waiting ? await openQuestions(url) : []
  const waitingSince = questions?.length ? Math.max(...questions.map((m) => m.at)) : undefined
  const busy = status?.busy
  return {
    ...(waiting === undefined ? {} : { waiting }),
    ...(waitingSince === undefined ? {} : { waitingSince }),
    ...(typeof busy === 'number' ? { busy } : {}),
    ...(pause?.paused ? { paused: true } : {}),
    ...(contextRead?.tokens === undefined ? {} : { tokens: contextRead.tokens }),
    ...(warm ? { contextAt: warm } : {}),
    ...(brief ? { brief } : {}),
    open: questions?.map((m) => m.id),
  }
}

type RailFile = {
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

/**
 * From the user settings: projects hosted on other machines (`remotes` maps machine → project → URL) and the project
 * folders hidden from the rail (`projectRail.hidden`).
 */
async function settingsOf(userHome: string) {
  try {
    const settings = JSON.parse(await readFile(userSettingsPath(userHome), 'utf8'))
    const hidden: unknown = settings.projectRail?.hidden
    return {
      remote: Object.entries(
        (settings.remotes ?? {}) as Record<string, Record<string, string>>,
      ).flatMap(([machine, projects]) =>
        Object.entries(projects).map(([name, url]) => ({ machine, name, url })),
      ),
      hidden: new Set(Array.isArray(hidden) ? hidden.filter((name) => typeof name === 'string') : []),
    }
  } catch {
    // Unreadable settings mean no remotes and nothing hidden.
    return { remote: [], hidden: new Set<string>() }
  }
}

const unitOf = async (root: string) =>
  `ultimate@${(await run('systemd-escape', ['--path', root])).stdout.trim()}.service`

/** The project's own `ultimate@` unit when its running process lives in it; the host project (no unit) has none. */
async function runningUnit(project: Project) {
  if (!project.root || !project.running || project.current) return undefined
  try {
    const cgroup = await readFile(`/proc/${project.running.pid}/cgroup`, 'utf8')
    const unit = cgroup.trim().split('/').at(-1)
    return unit === (await unitOf(project.root)) ? unit : undefined
  } catch {
    // A process that just ended, or a machine without systemd, offers no Stop.
    return undefined
  }
}

/** A local project that is not running and can be started: its folder exists and it is not a throwaway under /tmp. */
async function startable(project: Project) {
  if (!project.root || project.running || project.current || project.root.startsWith(tmpdir())) return false
  return (await stat(project.root).catch(() => undefined))?.isDirectory() ?? false
}

/** Whether that project's @lander is landing work right now (its conversations, read as `ultimate.conversations` does). */
async function landing(url: string) {
  const list = await call<{ label?: string; busy?: boolean; underway?: boolean }[]>(url, 'codemode', 'read', {
    op: 'conversations',
    args: [],
  })
  return list.some((c) => c.label === 'lander' && (c.busy || c.underway))
}


async function local(host: Host, root: unknown) {
  if (typeof root !== 'string') throw new Error('Expected { root: string }')
  const project = (await host.projects()).find((p) => p.root === root)
  if (!project) throw new Error(`${root} is not a known project`)
  return project
}

export const actions = {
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
    const [all, registry, { remote, hidden }] = await Promise.all([
      host.projects(),
      ports(host.userHome),
      settingsOf(host.userHome),
    ])
    const here = hostname()
    const hosted = new Set(remote.map((r) => r.name))
    const live = all
      .filter((project) => !hosted.has(project.name))
      .map((project) =>
        project.current ? { ...project, running: { pid: process.pid, url: host.system().process.url } } : project,
      )
      .filter((project) => project.running)
      .toSorted((a, b) => a.name.localeCompare(b.name))
    const stopped = (
      await Promise.all(all.map(async (p) => ((await startable(p)) && !hosted.has(p.name) ? [p] : [])))
    )
      .flat()
      .toSorted((a, b) => a.name.localeCompare(b.name))
    const abbr = abbreviations([
      ...live.map((project) => project.name),
      ...stopped.map((project) => project.name),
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
      abbr: abbr[live.length + stopped.length + i],
      current: false,
      url: r.url,
      machine: r.machine,
      remote: r.machine,
      ...place(r.name, false),
      ...(await icon(r.name)),
      ...(await details(r.url)),
    }))
    const inbox = file.inbox ?? {}
    const before = JSON.stringify({ inbox })
    const tiles = await Promise.all([
      ...live.map(async (project, i) => {
        const url = project.running!.url
        const port = project.root ? registry[project.root]?.port : undefined
        const key = project.root ?? project.name
        const [{ open, ...rest }, unit] = await Promise.all([
          details(url, basename(project.root ?? project.name) === 'hub'),
          runningUnit(project),
        ])
        const known = new Set(inbox[key] ?? [])
        if (open) inbox[key] = [...known].filter((id) => open.includes(id))
        const unseen = project.current ? undefined : open?.find((id) => !known.has(id))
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
          ...(unit ? { root: project.root, unit: true } : {}),
          ...(hidden.has(basename(project.root ?? project.name)) ? { hidden: true } : {}),
          ...rest,
          ...(unseen === undefined ? {} : { unseen }),
        }
      }),
      ...stopped.map(async (project, i) => {
        const folder = basename(project.root!)
        return {
          name: project.name,
          folder,
          abbr: abbr[live.length + i],
          current: false,
          url: `stopped:${project.root}`,
          machine: here,
          root: project.root,
          stopped: true,
          ...place(folder, true),
          ...(await icon(folder)),
          ...(hidden.has(folder) ? { hidden: true } : {}),
        }
      }),
      ...remoteTiles.map(async (tile) => {
        const { open: _, ...rest } = await tile
        return rest
      }),
    ])
    if (JSON.stringify({ inbox }) !== before)
      await writeRailFile(host.userHome, { ...file, inbox })
    return nested(tiles, file.parents)
  },

  /** `{ folder, hidden }`: adds the folder to `projectRail.hidden` in the user settings, or removes it. */
  async hide(args: unknown, ctx: ActionContext) {
    const { folder, hidden } = (args ?? {}) as { folder?: unknown; hidden?: unknown }
    if (typeof folder !== 'string' || typeof hidden !== 'boolean')
      throw new Error('Expected { folder: string, hidden: boolean }')
    await updateSettings(userSettingsPath(ctx.host.userHome), (settings) => {
      const rail = (settings.projectRail ?? {}) as { hidden?: string[] }
      const rest = (rail.hidden ?? []).filter((name) => name !== folder)
      settings.projectRail = { ...rail, hidden: hidden ? [...rest, folder] : rest }
    })
    return null
  },

  /** `{ root }`: busy conversations and whether its lander is landing, for the Stop confirm. */
  async stopCheck(args: unknown, { host }: { host: Host }) {
    const project = await local(host, (args as { root?: unknown })?.root)
    if (!project.running) throw new Error(`${project.name} is not running`)
    const [status, landingNow] = await Promise.all([
      call<{ busy?: number }>(project.running.url, 'status', 'status'),
      landing(project.running.url),
    ])
    return { busy: status.busy ?? 0, landing: landingNow }
  },

  /** `{ root, run }`: stops the project's unit and disables it (a reboot keeps it stopped), or enables and starts it. User-only. */
  async server(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host as unknown as Host
    const { root, run: on } = (args ?? {}) as { root?: unknown; run?: unknown }
    if (typeof on !== 'boolean') throw new Error('Expected { root: string, run: boolean }')
    const project = await local(host, root)
    if (on) {
      if (!(await startable(project))) throw new Error(`${project.name} is running or cannot be started here`)
      await run('systemctl', ['--user', 'enable', '--now', await unitOf(project.root!)])
      return null
    }
    const unit = await runningUnit(project)
    if (!unit) throw new Error(`${project.name} does not run in its own ultimate@ unit, so the rail cannot stop it`)
    if (await landing(project.running!.url))
      throw new Error(`${project.name}'s lander is landing work; stop it once the landing is done`)
    await run('systemctl', ['--user', 'disable', '--now', unit])
    return null
  },
}

export const userActions = ['seen', 'server']

export default function projectRail() {
  return defineExtension({ name: 'project-rail' })
}
