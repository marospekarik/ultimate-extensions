import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'

type Host = {
  userHome: string
  projects(): Promise<{ name: string; root?: string; current: boolean; running?: { url: string } }[]>
  system(): { process: { url: string } }
}
type Message = { id: number; from: number | 'user'; to: unknown; reply: boolean; state: string; text: string; at: number; questions?: { text: string }[] }
type Todo = { text: string; owner: string; at: number; done?: number }
type Conversation = { id: number; inputAt?: number; title?: string; label?: string; busy?: boolean; concluded?: boolean }
type Landed = { outcome: string; reason?: string; sha?: string; at: string; conversationId?: string; subject?: { title?: string }; tip: string; steps?: { at: number }[] }
type Event = { project: string; port?: number; path: string; what: string; at: number }

const JOTS = '.ultimate/reports/hub-345bc161/jots'
const DIGEST_CAP = 30
const IMAGE_LIMIT = 10 * 1_048_576

const TIMEOUT = 3000

async function call<T>(url: string, extension: string, name: string, args: unknown = null): Promise<T> {
  const response = await fetch(`${url}/api/extensions/${extension}/actions/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({ args }),
    signal: AbortSignal.timeout(TIMEOUT),
  })
  const answer = (await response.json()) as { result: T; error?: string }
  if (!response.ok) throw new Error(answer.error ?? `${extension}/${name} answered ${response.status}`)
  return answer.result
}

const read = <T>(url: string, op: string, ...args: unknown[]) => call<T>(url, 'codemode', 'read', { op, args })
const gist = (text: string) => text.split('\n').map((line) => line.replace(/[*`#]/g, '').trim()).find(Boolean)?.slice(0, 80) ?? ''

async function json(path: string): Promise<any> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    // A missing registry or readings file leaves that part of the summary out.
    return {}
  }
}

async function one(name: string, url: string, port: number | undefined) {
  const [standing, board, todos, conversations, workspaces] = await Promise.all([
    read<{ ultimate?: number }>(url, 'doc', 'ultimate.standing-agents', 1),
    read<{ messages: Message[] }>(url, 'doc', 'board', 1),
    read<{ items: Todo[] }>(url, 'doc', 'todos', 1).catch(() => ({ items: [] })),
    read<Conversation[]>(url, 'conversations'),
    read<{ results: Record<string, Landed> }>(url, 'doc', 'ultimate.workspaces', 1),
  ])
  const waiting = board.messages
    .filter((m) => m.to === 'user' && m.reply && m.state === 'delivered')
    .map((m) => ({
      kind: 'question',
      project: name,
      port,
      path: m.from === 'user' ? '/?inbox' : `/?conversation=${m.from}`,
      title: gist(m.questions?.[0]?.text ?? m.text),
      at: m.at,
    }))
  const mine = todos.items.filter((t) => t.owner === 'user' && !t.done)
  if (mine.length)
    waiting.push({ kind: 'todo', project: name, port, path: '/?inbox', title: `${mine.length} to-do${mine.length > 1 ? 's' : ''}: ${gist(mine[0].text)}`, at: Math.min(...mine.map((t) => t.at)) })
  const busy = conversations
    .filter((c) => c.busy && c.label === 'coordinator' && !c.concluded)
    .map((c) => ({ project: name, port, path: `/?conversation=${c.id}`, title: (c.title ?? `#${c.id}`).slice(0, 60) }))
  const landed = Object.values(workspaces.results)
    .filter((r) => r.outcome === 'landed')
    .at(-1)
  const results = Object.values(workspaces.results)
  const landedIds = new Set(results.filter((r) => r.outcome === 'landed').map((r) => Number(r.conversationId)))
  const events: Event[] = []
  for (const r of results) {
    const at = r.steps?.at(-1)?.at
    const path = `/?conversation=${r.conversationId}`
    const title = (r.subject?.title ?? '').slice(0, 70)
    if (at && r.outcome === 'landed') events.push({ project: name, port, path, at, what: `landed ${r.sha?.slice(0, 7)} ${title}` })
    else if (at && r.outcome === 'failed') events.push({ project: name, port, path, at, what: `landing failed: ${title}` })
  }
  for (const c of conversations) {
    if (!c.inputAt) continue
    const title = (c.title ?? `#${c.id}`).slice(0, 70)
    const path = `/?conversation=${c.id}`
    if (c.label === 'coordinator' && c.concluded && !landedIds.has(c.id)) events.push({ project: name, port, path, at: c.inputAt, what: `finished ${title}` })
    else if (c.label?.startsWith('dream') && c.concluded) events.push({ project: name, port, path, at: c.inputAt, what: `${c.label} done` })
  }
  return {
    events,
    project: { name, port, ultimate: standing?.ultimate },
    waiting,
    busy,
    landed: landed && { project: name, port, conversation: Number(landed.conversationId), path: `/?conversation=${landed.conversationId}`, title: landed.subject?.title ?? '', sha: landed.sha?.slice(0, 7), at: conversations.find((c) => c.id === Number(landed.conversationId))?.inputAt ?? 0 },
  }
}

const day = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

async function latestJots(home: string, count: number) {
  const dir = join(home, JOTS)
  const files = (await readdir(dir).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? [] : Promise.reject(error)))).filter((f) => f.endsWith('.md')).sort().reverse()
  const jots: { day: string; time: string; text: string }[] = []
  for (const file of files) {
    const lines = (await readFile(join(dir, file), 'utf8')).split('\n').filter((l) => l.startsWith('- ')).reverse()
    for (const line of lines) jots.push({ day: file.slice(0, -3), time: line.slice(2, 7), text: line.slice(8) })
    if (jots.length >= count) break
  }
  return jots.slice(0, count)
}

export const actions = {
  /** Append one line `- HH:MM text` to today's jots file in the hub project's reports. `images` ({name, mimeType, data base64}, at most 10 MB each) are saved beside it in `YYYY-MM-DD/HHMMSS-<n>.<ext>` and linked on the same line. */
  async jot(args: { text?: string; images?: { name?: string; mimeType?: string; data?: string }[] } | null, { host }: { host: Host }) {
    const text = args?.text?.replace(/\s*\n\s*/g, ' ').trim() ?? ''
    const images = args?.images ?? []
    if (!text && !images.length) throw new Error('jot needs {text}: a non-empty string, or {images}')
    const files = images.map((image, index) => {
      const bytes = Buffer.from(image.data ?? '', 'base64')
      if (!bytes.length) throw new Error(`jot image ${index + 1} has no base64 data`)
      if (bytes.length > IMAGE_LIMIT) throw new Error(`jot image ${index + 1} is ${Math.ceil(bytes.length / 1_048_576)} MB; the limit is ${IMAGE_LIMIT / 1_048_576} MB per image`)
      const ext = /^image\/(png|jpe?g|gif|webp)$/.exec(image.mimeType ?? '')?.[1]
      if (!ext) throw new Error(`jot image ${index + 1} has type ${image.mimeType}; send image/png, image/jpeg, image/gif or image/webp`)
      return { bytes, ext: ext === 'jpeg' ? 'jpg' : ext }
    })
    const now = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    const dir = join(host.userHome, JOTS)
    const stamp = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
    const links: string[] = []
    if (files.length) await mkdir(join(dir, day(now)), { recursive: true })
    for (const [index, file] of files.entries()) {
      const name = `${stamp}-${index + 1}.${file.ext}`
      await writeFile(join(dir, day(now), name), file.bytes)
      links.push(`![](${day(now)}/${name})`)
    }
    await mkdir(dir, { recursive: true })
    await appendFile(join(dir, `${day(now)}.md`), `- ${two(now.getHours())}:${two(now.getMinutes())} ${[text, ...links].filter(Boolean).join(' ')}\n`)
    return { ok: true, day: day(now), time: now.toTimeString().slice(0, 5), images: links.length }
  },

  /** Compact JSON for the phone widget: what waits on the user in every running project, what is busy, the Plans, the digest of events since `since` (epoch ms) and the latest jots. */
  async summary(args: { since?: number } | null, { host }: { host: Host }) {
    const since = args?.since ?? Date.now() - 86_400_000
    const [projects, registry, plans, jots] = await Promise.all([
      host.projects(),
      json(join(host.userHome, '.ultimate/tailscale.json')),
      json(join(host.userHome, '.ultimate/subscriptions.json')),
      latestJots(host.userHome, 5),
    ])
    const own = host.system().process.url
    const parts = await Promise.all(
      projects
        .flatMap((p) => {
          const url = p.current ? own : p.running?.url
          return url ? [{ name: p.name || basename(p.root ?? ''), url, port: p.root ? registry.ports?.[p.root]?.port : undefined }] : []
        })
        .map(({ name, url, port }) =>
          one(name, url, port).catch((error: Error) => ({ project: { name, port, error: error.message }, waiting: [], busy: [], landed: undefined, events: [] })),
        ),
    )
    const waiting = parts.flatMap((p) => p.waiting).toSorted((a, b) => a.at - b.at)
    const claude = plans.claude?.info?.unifiedWindows?.seven_day?.utilization
    const agy = plans.antigravity?.groups?.[0]?.windows?.find((w: { label: string }) => w.label === 'week')?.used
    const digest = parts.flatMap((p) => p.events).filter((e) => e.at > since).toSorted((a, b) => b.at - a.at)
    return {
      digest: digest.slice(0, DIGEST_CAP),
      digestCount: digest.length,
      jots,
      count: waiting.length,
      waiting: waiting.slice(0, 5),
      busy: parts.flatMap((p) => p.busy).slice(0, 5),
      busyCount: parts.reduce((n, p) => n + p.busy.length, 0),
      failed: parts.flatMap((p) => ('error' in p.project ? [p.project.name] : [])),
      landed: parts.flatMap((p) => (p.landed ? [p.landed] : [])).toSorted((a, b) => b.at - a.at)[0],
      projects: parts.map((p) => p.project),
      claudeWeek: claude === undefined ? undefined : Math.round(claude * 100),
      agyWeek: agy === undefined ? undefined : Math.round(agy * 100),
    }
  },
}

export default function phoneWidget() {
  return defineExtension({ name: 'phone-widget' })
}
