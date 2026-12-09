import { readFile } from 'node:fs/promises'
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
type Landed = { outcome: string; sha?: string; at: string; conversationId?: string; subject?: { title?: string }; tip: string }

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
  return {
    project: { name, port, ultimate: standing?.ultimate },
    waiting,
    busy,
    landed: landed && { project: name, port, conversation: Number(landed.conversationId), path: `/?conversation=${landed.conversationId}`, title: landed.subject?.title ?? '', sha: landed.sha?.slice(0, 7), at: conversations.find((c) => c.id === Number(landed.conversationId))?.inputAt ?? 0 },
  }
}

export const actions = {
  /** Compact JSON for the phone widget: what waits on the user in every running project, what is busy, the Plans. */
  async summary(_args: unknown, { host }: { host: Host }) {
    const [projects, registry, plans] = await Promise.all([
      host.projects(),
      json(join(host.userHome, '.ultimate/tailscale.json')),
      json(join(host.userHome, '.ultimate/subscriptions.json')),
    ])
    const own = host.system().process.url
    const parts = await Promise.all(
      projects
        .flatMap((p) => {
          const url = p.current ? own : p.running?.url
          return url ? [{ name: p.name || basename(p.root ?? ''), url, port: p.root ? registry.ports?.[p.root]?.port : undefined }] : []
        })
        .map(({ name, url, port }) =>
          one(name, url, port).catch((error: Error) => ({ project: { name, port, error: error.message }, waiting: [], busy: [], landed: undefined })),
        ),
    )
    const waiting = parts.flatMap((p) => p.waiting).toSorted((a, b) => a.at - b.at)
    const claude = plans.claude?.info?.unifiedWindows?.seven_day?.utilization
    const agy = plans.antigravity?.groups?.[0]?.windows?.find((w: { label: string }) => w.label === 'week')?.used
    return {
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
