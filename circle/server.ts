import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseEnv } from 'node:util'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension, GenerationTask, hook, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@/../../server/extensions.ts'
import type { ActionContext } from '@/../../server/actions.ts'
import { every, retryAfter } from '@/../../lib/timers.shared.ts'
import { imagesOf } from '@/../../lib/entries.shared.ts'
import { CircleChanged } from './refs.ts'
import { Messages, MessagesApi } from '@/../../extensions/messages/api.ts'
import type { Message } from '@/../../extensions/messages/api.ts'
import { ConversationsApi } from '@/../../extensions/conversations/api.ts'
import { aadOf, fingerprint, memberChain, open, seal, signatureOk, signWire } from './crypto.ts'
import type { Keys } from './crypto.ts'
import { CARD_ID, circleInput, idOf, parseAnswerBody, parseShareBody, parseWire, RULES, ruleMet } from './records.ts'
import type { Answer, AnswerBody, Given, Member, Members, Rule, ShareBody, Wire } from './records.ts'

/**
 * Circle: "Ask the circle" on an answer card sends it, with a brief the asker reviewed, to every founder in the group
 * through an end-to-end encrypted relay. Each founder answers with the real card; the asking branch continues when the
 * asker's rule is met, with every answer in one input.
 */

const PING_MS = 30_000
const IMAGE_BYTES = 400 * 1024
const MAX_IMAGES = 3

type Setting = { me: string; group: string; relay: string; creator: string; creatorFingerprint: string; projects: string[] }

const dataDir = (host: ExtensionHost) => join(host.userHome, '.ultimate/circle')

async function settingOf(host: ExtensionHost): Promise<Setting | string> {
  const raw = await readFile(join(host.userHome, '.ultimate/settings.json'), 'utf8').then(
    (t) => (JSON.parse(t) as { circle?: { [k: string]: unknown } }).circle,
    () => undefined,
  )
  const need = 'Add "circle": { "me", "group", "relay", "creator", "creatorFingerprint", "projects" } to ~/.ultimate/settings.json'
  if (!raw) return need
  const { me, group, relay, creator, creatorFingerprint, projects } = raw
  if (![me, group, relay, creator, creatorFingerprint].every((v) => typeof v === 'string') || !Array.isArray(projects)) return need
  return {
    me: me as string,
    group: group as string,
    relay: (relay as string).replace(/\/$/, ''),
    creator: creator as string,
    creatorFingerprint: creatorFingerprint as string,
    projects: projects.filter((p): p is string => typeof p === 'string'),
  }
}

/** The relay token (`CIRCLE_TOKEN` in `~/.ultimate/circle/.env`) and this person's keys (`keys.json`). */
async function secretsOf(host: ExtensionHost) {
  const env = await readFile(join(dataDir(host), '.env'), 'utf8').then(parseEnv, () => ({}) as NodeJS.Dict<string>)
  const keys = await readFile(join(dataDir(host), 'keys.json'), 'utf8').then((t) => JSON.parse(t) as Keys, () => undefined)
  return { token: env.CIRCLE_TOKEN, keys }
}

type Shared = { card: string; at: string; rule: Rule; asked: string[]; auto?: true; closed?: true }
type Local = { shared: { [messageId: string]: Shared }; pending: Wire[] }

const localFile = (host: ExtensionHost) => join(host.home, 'circle.json')
async function readLocal(host: ExtensionHost): Promise<Local> {
  const read = await readFile(localFile(host), 'utf8').then((t) => JSON.parse(t) as Partial<Local>, (): Partial<Local> => ({}))
  return { shared: read.shared ?? {}, pending: read.pending ?? [] }
}
async function writeLocal(host: ExtensionHost, local: Local) {
  await mkdir(host.home, { recursive: true })
  await writeFile(localFile(host), JSON.stringify(local, null, 2))
}

// ---------- what the relay holds, verified ----------

export type CardView = {
  card: string
  from: string
  at: string
  body: ShareBody
  images: number
  asked: string[]
  answers: Given[]
  closed?: 'answered' | 'withdrawn'
}
export type View = {
  me?: string
  group?: string
  project: string
  enabled: boolean
  setup: string[]
  online: boolean
  fingerprint?: string
  members: { name: string; fingerprint: string }[]
  incoming: (CardView & { mine?: Given })[]
  outgoing: { [messageId: string]: CardView & { rule: Rule } }
  refused: { id: string; why: string }[]
}

type State = {
  records: Map<string, Wire>
  seq: number
  online: boolean
  error?: string
  socket?: WebSocket
  opened: Map<string, Buffer[]>
  stop?: () => void
}
const stateOf = (host: ExtensionHost) => host.resource<State>('circle.state', () => ({ records: new Map(), seq: 0, online: false, opened: new Map() }))

/** Everything the relay holds, checked: the member list, then each card and its answers. */
function derive(state: State, setting: Setting, keys: Keys) {
  const wrongId = [...state.records.values()].filter((r) => r.group === setting.group && r.id !== idOf(r))
  const all = [...state.records.values()].filter((r) => r.group === setting.group && r.id === idOf(r))
  const lists = all.filter((r): r is Extract<Wire, { kind: 'members' }> => r.kind === 'members')
  const { list, refused } = memberChain(lists, setting.creator, setting.creatorFingerprint)
  refused.push(...wrongId.map((r) => ({ id: r.id, why: 'its id does not match its contents' })))
  const cards = new Map<string, CardView>()
  if (!list) return { list, cards, refused }
  const member = (name: string) => list.members.find((m) => m.name === name)
  const openIt = (r: Wire & { seal: { keys: object } }) => {
    const hit = state.opened.get(r.id)
    if (hit) return hit
    const parts = open((r as Extract<Wire, { kind: 'share' }>).seal, setting.me, keys, aadOf(setting.group, r.id))
    state.opened.set(r.id, parts)
    return parts
  }
  const check = (r: Wire, why: () => string | undefined) => {
    const signer = member(r.by)
    const reason = !signer ? `${r.by} is not a member` : !signatureOk(r, signer.sign) ? `not signed by ${r.by}'s key` : why()
    if (reason) refused.push({ id: r.id, why: reason })
    return !reason
  }
  for (const r of all) {
    if (r.kind !== 'share' || !check(r, () => (r.rev !== 1 ? 'an unknown revision' : undefined))) continue
    if (!r.to.includes(setting.me) && r.by !== setting.me) continue
    try {
      const [first, ...images] = openIt(r)
      const body = parseShareBody(first!.toString('utf8'))
      if (!body) throw new Error('not a circle card')
      cards.set(r.card, { card: r.card, from: r.by, at: r.at, body, images: images.length, asked: r.to, answers: [] })
    } catch (error) {
      refused.push({ id: r.id, why: `cannot open it: ${(error as Error).message}` })
    }
  }
  for (const r of all) {
    if (r.kind === 'answer') {
      const card = cards.get(r.card)
      if (!card) continue
      if (!check(r, () => (r.rev !== 1 ? 'an unknown revision' : !card.asked.includes(r.by) ? `${r.by} was not asked` : card.closed ? 'the card was closed' : undefined))) continue
      try {
        const body = parseAnswerBody(openIt(r)[0]!.toString('utf8'))
        if (!body) throw new Error('not an answer')
        card.answers.push({ by: r.by, answers: body.answers, ...(body.note ? { note: body.note } : {}), at: r.at })
      } catch (error) {
        refused.push({ id: r.id, why: `cannot open it: ${(error as Error).message}` })
      }
    }
    if (r.kind === 'closed') {
      const card = cards.get(r.card)
      if (card && check(r, () => (r.by !== card.from ? `only ${card.from} closes it` : undefined))) card.closed = r.reason
    }
  }
  return { list, cards, refused }
}

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const inPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)

let names = new Map<string, string>()
const projectName = (host: ExtensionHost) => names.get(host.home) ?? basename(host.projectRoot)

async function view(host: ExtensionHost): Promise<View> {
  const project = projectName(host)
  const empty = { project, enabled: false, online: false, members: [], incoming: [], outgoing: {}, refused: [] }
  const setting = await settingOf(host)
  if (typeof setting === 'string') return { ...empty, setup: [setting] }
  if (!setting.projects.includes(project)) return { ...empty, setup: [] }
  const { token, keys } = await secretsOf(host)
  const setup = [
    ...(keys ? [] : ['Make your keys: node ~/.ultimate/extensions/circle/setup.ts key']),
    ...(token ? [] : ['Put CIRCLE_TOKEN in ~/.ultimate/circle/.env']),
  ]
  const state = stateOf(host)
  if (!keys) return { ...empty, me: setting.me, group: setting.group, enabled: true, setup }
  const { list, cards, refused } = derive(state, setting, keys)
  if (!list && state.online) setup.push(`No member list from ${setting.creator} that matches the fingerprint you pinned`)
  if (list && !list.members.some((m) => m.name === setting.me && m.sign === keys.sign)) setup.push(`The member list has no line with your keys; send your key line to ${setting.creator}`)
  if (state.error) setup.push(state.error)
  const local = await readLocal(host)
  const first = setting.projects[0] === project
  const incoming = [...cards.values()]
    .filter((c) => c.from !== setting.me && !c.closed && (c.body.project === project || (first && !setting.projects.includes(c.body.project))))
    .map((c) => {
      const mine = c.answers.find((a) => a.by === setting.me) ?? pendingAnswer(local, c.card, setting.me, state, keys, setting.group)
      if (mine) return { ...c, mine }
      const { note: _, ...body } = c.body
      return { ...c, body: { ...body, picks: [] }, answers: [] }
    })
  const outgoing: View['outgoing'] = {}
  for (const [id, s] of Object.entries(local.shared)) {
    const card = cards.get(s.card)
    if (card) outgoing[id] = { ...card, rule: s.rule }
  }
  return {
    me: setting.me,
    group: setting.group,
    project,
    enabled: true,
    setup,
    online: state.online,
    fingerprint: fingerprint(keys),
    members: (list?.members ?? []).map((m) => ({ name: m.name, fingerprint: fingerprint(m) })),
    incoming,
    outgoing,
    refused,
  }
}

/** My answer while it waits in the outbox, so the card shows it as given. */
function pendingAnswer(local: Local, card: string, me: string, state: State, keys: Keys, group: string): Given | undefined {
  const w = local.pending.find((p) => p.kind === 'answer' && p.card === card && p.by === me) as Extract<Wire, { kind: 'answer' }> | undefined
  if (!w) return undefined
  const body = parseAnswerBody(open(w.seal, me, keys, aadOf(group, w.id))[0]!.toString('utf8'))
  return body && { by: me, answers: body.answers, ...(body.note ? { note: body.note } : {}), at: w.at }
}

// ---------- the relay connection ----------

/** POSTs `w` to the relay; `false` when the relay is out of reach. A duplicate counts as sent. */
async function post(setting: Setting, token: string, w: Wire): Promise<boolean> {
  const response = await fetch(`${setting.relay}/g/${setting.group}/records`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(w),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => undefined)
  if (!response) return false
  if (response.ok || response.status === 409) return true
  const why = ((await response.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${response.status}`
  if (response.status >= 500) return false
  throw new Error(`The relay refused ${w.id}: ${why}`)
}

async function send(host: ExtensionHost, setting: Setting, token: string, w: Wire) {
  const sent = await post(setting, token, w)
  const local = await readLocal(host)
  if (!sent) local.pending.push(w)
  await writeLocal(host, local)
  return sent
}

async function flush(host: ExtensionHost, setting: Setting, token: string) {
  const local = await readLocal(host)
  if (!local.pending.length) return
  const left: Wire[] = []
  for (const w of local.pending) {
    try {
      if (!(await post(setting, token, w))) left.push(w)
    } catch (error) {
      host.notice(`Circle: dropped a saved record: ${(error as Error).message}`)
    }
  }
  await writeLocal(host, { ...(await readLocal(host)), pending: left })
}

const changed = (host: ExtensionHost, group: string) =>
  host
    .harness()
    .commit((tx) => host.emit(tx, CircleChanged, { group, records: stateOf(host).records.size }), context)
    .catch((error: unknown) => host.notice(`Circle: ${String(error)}`))

/** One live WebSocket to the group's mailbox: catch up from the last record seen, then get each new one at once. */
function connect(host: ExtensionHost, setting: Setting, token: string) {
  const state = stateOf(host)
  let closed = false
  let backoff = 1_000
  let cancelRetry: (() => void) | undefined
  let catchUp: Promise<void> = Promise.resolve()
  const settle = () => {
    catchUp = catchUp.then(async () => {
      await flush(host, setting, token)
      await continueBranches(host, setting)
      await changed(host, setting.group)
    }).catch((error: unknown) => host.notice(`Circle: ${(error as Error).message}`))
  }
  const open = () => {
    const url = `${setting.relay.replace(/^http/, 'ws')}/g/${setting.group}/ws?after=${state.seq}`
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } } as unknown as string[])
    state.socket = ws
    let live = false
    ws.onmessage = (event) => {
      if (event.data === 'pong') return
      let data: { seq?: number; body?: string; caughtUp?: number }
      try {
        data = JSON.parse(String(event.data)) as typeof data
      } catch {
        host.notice(`Circle: the relay sent something that is not JSON: ${String(event.data).slice(0, 80)}`)
        return
      }
      if (data.caughtUp !== undefined) {
        live = true
        backoff = 1_000
        state.online = true
        delete state.error
        settle()
        return
      }
      if (typeof data.seq !== 'number' || typeof data.body !== 'string') return
      state.seq = Math.max(state.seq, data.seq)
      const w = parseWire(data.body)
      if (w && !state.records.has(w.id)) state.records.set(w.id, w)
      if (live) settle()
    }
    ws.onclose = (event) => {
      state.online = false
      if (event.code === 1006 && !live) state.error = `The relay ${setting.relay} is out of reach; cards wait in the outbox`
      if (closed) return
      cancelRetry = retryAfter(backoff, open, { unref: true })
      backoff = Math.min(backoff * 2, 60_000)
      void changed(host, setting.group)
    }
    ws.onerror = () => undefined
  }
  open()
  const stopPing = every(PING_MS, () => state.socket?.readyState === WebSocket.OPEN && state.socket.send('ping'), { unref: true })
  return () => {
    closed = true
    cancelRetry?.()
    stopPing()
    state.socket?.close()
  }
}

// ---------- continuing the asking branch ----------

/** Each of my shared cards whose rule is met answers its message with every answer; a card no longer open closes. */
async function continueBranches(host: ExtensionHost, setting: Setting) {
  const { token, keys } = await secretsOf(host)
  if (!token || !keys) return
  const { cards } = derive(stateOf(host), setting, keys)
  const local = await readLocal(host)
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
  for (const [id, s] of Object.entries(local.shared)) {
    if (s.closed) continue
    const card = cards.get(s.card)
    const message = log?.messages.find((m) => m.id === Number(id))
    const waiting = message?.state === 'delivered'
    if (waiting && card && ruleMet(s.rule, s.asked, card.answers.map((a) => a.by))) {
      s.auto = true
      await writeLocal(host, local)
      const text = inputFor(Number(id), card, s, false)
      await host.need(MessagesApi).answer(Number(id), text, context).catch((error: unknown) => {
        if (!/no longer open/.test((error as Error).message)) throw error
      })
    } else if (waiting || !card) continue
    const reason = message?.state === 'dismissed' ? 'withdrawn' : 'answered'
    await send(host, setting, token, signWire({ v: 1, kind: 'closed', group: setting.group, by: setting.me, at: now(), card: s.card, reason }, keys))
    s.closed = true
    await writeLocal(host, local)
  }
}

function inputFor(messageId: number, card: CardView, s: Shared, bySend: boolean) {
  const asker: Given = { by: `${card.from} (asked)`, answers: card.body.picks, ...(card.body.note ? { note: card.body.note } : {}), at: card.at }
  return circleInput({
    messageId,
    questions: card.body.questions,
    rule: s.rule,
    asked: s.asked,
    given: [...(card.body.picks.length ? [asker] : []), ...card.answers],
    refused: [],
    bySend,
  })
}

/** When the user sends a shared card himself before the rule is met, the branch reads the answers so far with it. */
async function noteForSend(host: ExtensionHost, re: number): Promise<string | undefined> {
  const s = (await readLocal(host)).shared[String(re)]
  if (!s || s.auto) return undefined
  const setting = await settingOf(host)
  const { keys } = await secretsOf(host)
  if (typeof setting === 'string' || !keys) return undefined
  const card = derive(stateOf(host), setting, keys).cards.get(s.card)
  return card && inputFor(re, { ...card, body: { ...card.body, picks: [] } }, s, true)
}

// ---------- the brief ----------

const BRIEF_SYSTEM = `You write a short context brief for co-founders who must answer a decision card that another founder's coding agent asked. They did not see the work. Write in Simplified Technical English: short sentences, active voice, simple words.

Write Markdown with these parts, at most 180 words in total:
- **What the work is:** one or two sentences on what the branch builds and why.
- **Why it asks:** what the decision blocks.
- **The options:** one line per option: what it changes, what it costs.
- **Already decided:** earlier decisions that limit the choice, if any.

Use only facts from the input. Leave out secrets, tokens, keys, private file paths, personal data and internal ids. Return only the brief.`

async function briefFor(host: ExtensionHost, message: Message, signal: AbortSignal) {
  const conversations = host.need(ConversationsApi)
  const model = await conversations.summaryModel()
  if (!model) throw new Error('Choose an available summary model in Settings to write the brief, or write it yourself')
  const branch = message.from as ConversationId
  const goal = host.doc('goal')
  const goals = goal ? ((await host.harness().snapshot(goal, branch, context)) as { goals?: { text: string; criteria: { text: string }[]; decisions: { question: string; picked: string; reason: string }[]; ended?: unknown }[] } | undefined) : undefined
  const open = goals?.goals?.findLast((g) => !g.ended)
  const handle = await host.harness().conversation(branch, context)
  const page = handle ? await handle.entries({}, 40, undefined, context) : undefined
  const turns = (page?.items ?? [])
    .flatMap((e) => (e.kind === 'pi.user' || e.kind === 'pi.assistant' ? [`${e.kind === 'pi.user' ? 'Input' : 'Agent'}: ${textOf(e).slice(0, 1500)}`] : []))
    .filter((t) => t.length > 8)
    .slice(0, 8)
    .toReversed()
  const conversation = host.conversations().find((c) => c.id === branch)
  const input = [
    `Branch: ${conversation?.title ?? `#${branch}`}`,
    open ? `Goal: ${open.text}\nCriteria:\n${open.criteria.map((c) => `- ${c.text}`).join('\n')}\nDecisions:\n${open.decisions.map((d) => `- ${d.question}: ${d.picked} (${d.reason})`).join('\n')}` : '',
    `Recent turns:\n${turns.join('\n\n')}`,
    `The card:\n${message.text}\n\nQuestions:\n${(message.questions ?? []).map((q) => `${q.ref ?? '-'} ${q.text}: ${(q.options ?? []).map((o) => `${o.key ?? ''}) ${o.label}${o.detail ? ` — ${o.detail}` : ''}`).join('; ')}`).join('\n')}`,
  ].filter(Boolean).join('\n\n')
  const response = await conversations.askSummaryModel(host.modelRuntime, BRIEF_SYSTEM, input, signal, { model, maxTokens: 2048 })
  if (response.stopReason !== 'stop' || !response.text.trim()) throw new Error('The summary model returned no brief; write it yourself')
  return response.text.trim()
}

const textOf = (e: EntryRecord) =>
  (e.model ?? [])
    .flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.flatMap((b) => (b.type === 'text' ? [b.text] : []))))
    .join('\n')

// ---------- images ----------

async function imagesFor(host: ExtensionHost, message: Message) {
  if (!message.images) return { images: [] as Buffer[], dropped: [] as string[] }
  const entry = (await host.harness().commit((tx) => tx.entry(message.images!.entry), context)) as EntryRecord | undefined
  const images: Buffer[] = []
  const dropped: string[] = []
  for (const [i, image] of imagesOf(entry).entries()) {
    const webp = i < MAX_IMAGES ? await toWebp(Buffer.from(image.data, 'base64')) : undefined
    if (webp) images.push(webp)
    else dropped.push(`image ${i + 1}`)
  }
  return { images, dropped }
}

async function toWebp(bytes: Buffer): Promise<Buffer | undefined> {
  for (const [px, quality] of [[1600, 75], [1200, 60], [900, 50]] as const) {
    const out = await new Promise<Buffer | undefined>((resolve) => {
      const child = execFile(
        'ffmpeg',
        ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale='min(${px},iw)':'min(${px},ih)':force_original_aspect_ratio=decrease`, '-c:v', 'libwebp', '-quality', String(quality), '-f', 'webp', 'pipe:1'],
        { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 60_000 },
        (error, stdout) => resolve(error ? undefined : stdout),
      )
      child.stdin?.end(bytes)
    })
    if (!out) throw new Error('ffmpeg could not encode a screenshot as WebP: install ffmpeg with libwebp')
    if (out.length <= IMAGE_BYTES) return out
  }
  return undefined
}

// ---------- actions ----------

const personOnly = (ctx: ActionContext) => {
  if (ctx.by.source !== 'person') throw new Error('Only a person shares a card with the circle or answers one: press the button yourself')
}

async function ready(host: ExtensionHost) {
  const setting = await settingOf(host)
  if (typeof setting === 'string') throw new Error(setting)
  if (!setting.projects.includes(projectName(host))) throw new Error(`Circle is off in ${projectName(host)}; add it to circle.projects`)
  const { token, keys } = await secretsOf(host)
  if (!token || !keys) throw new Error('Circle is not set up: run node ~/.ultimate/extensions/circle/setup.ts key, and put CIRCLE_TOKEN in ~/.ultimate/circle/.env')
  const { list, cards } = derive(stateOf(host), setting, keys)
  if (!list) throw new Error(`No verified member list yet from ${setting.creator}`)
  return { setting, token, keys, list, cards }
}

async function openMessage(host: ExtensionHost, messageId: unknown) {
  if (typeof messageId !== 'number') throw new Error('messageId is required')
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const message = log?.messages.find((m) => m.id === messageId)
  if (!message || message.to !== 'user' || message.state !== 'delivered' || !message.reply || !message.questions?.length)
    throw new Error('That card no longer waits for an answer')
  return message
}

const text = (v: unknown, max = 6000) => (typeof v === 'string' && v.length <= max ? v.trim() : undefined)
const answersOf = (v: unknown): Answer[] =>
  Array.isArray(v) ? v.filter((a): a is Answer => a && typeof a.question === 'string' && (typeof a.answer === 'string' || Array.isArray(a.answer))) : []
const readersOf = (list: Members, names: string[]): Member[] => list.members.filter((m) => names.includes(m.name))

export const actions = {
  async state(_args: unknown, ctx: ActionContext) {
    return view(ctx.host)
  },
  async image(args: unknown, ctx: ActionContext) {
    const { card, n } = (args ?? {}) as { card?: unknown; n?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card) || typeof n !== 'number') throw new Error('card and n are required')
    const parts = stateOf(ctx.host).opened.get(`share-${card}-1`)
    const part = parts?.[n + 1]
    if (!part) throw new Error('That image is not part of a verified card')
    return { data: part.toString('base64'), mimeType: 'image/webp' }
  },
  /** `{ messageId }` → `{ brief }`: a draft brief from the asking branch, for the asker to review. */
  async brief(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const message = await openMessage(ctx.host, (args as { messageId?: unknown } | null)?.messageId)
    return { brief: await briefFor(ctx.host, message, ctx.signal) }
  },
  /** `{ messageId, picks, note, brief, rule }`: seals open card `messageId` for every other member and sends it. */
  async share(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host
    const a = (args ?? {}) as { messageId?: unknown; picks?: unknown; note?: unknown; brief?: unknown; rule?: unknown }
    const brief = text(a.brief)
    if (!brief) throw new Error('Write or keep a brief: the others need it to judge the card')
    const rule = (typeof a.rule === 'string' && a.rule in RULES ? a.rule : 'all') as Rule
    const message = await openMessage(host, a.messageId)
    const { setting, token, keys, list } = await ready(host)
    const local = await readLocal(host)
    if (local.shared[String(message.id)]) throw new Error('This card is already with the circle')
    const asked = list.members.map((m) => m.name).filter((n) => n !== setting.me)
    if (!asked.length) throw new Error('The member list has nobody else yet')
    const card = `${projectName(host).toLowerCase().replace(/[^a-z0-9.-]/g, '-')}-${message.id}-${Date.now().toString(36)}`
    const { images, dropped } = await imagesFor(host, message)
    const conversation = host.conversations().find((c) => c.id === message.from)
    const body: ShareBody = {
      project: projectName(host),
      branch: `#${String(message.from)}${conversation?.title ? ` ${conversation.title}` : ''}`,
      text: message.text,
      questions: message.questions ?? [],
      picks: answersOf(a.picks),
      ...(text(a.note) ? { note: text(a.note)! } : {}),
      brief,
      rule,
      ...(dropped.length ? { dropped } : {}),
    }
    const id = `share-${card}-1`
    const sealed = seal([Buffer.from(JSON.stringify(body)), ...images], readersOf(list, [setting.me, ...asked]), aadOf(setting.group, id))
    const w = signWire<Extract<Wire, { kind: 'share' }>>({ v: 1, kind: 'share', group: setting.group, by: setting.me, at: now(), card, rev: 1, to: asked, seal: sealed }, keys)
    local.shared[String(message.id)] = { card, at: w.at, rule, asked }
    await writeLocal(host, local)
    const sent = await send(host, setting, token, w)
    if (sent) stateOf(host).records.set(w.id, w)
    return { card, sent, dropped }
  },
  /** `{ card, answers, note }`: my signed answer, sealed for every member. */
  async answer(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host
    const { card, answers, note } = (args ?? {}) as { card?: unknown; answers?: unknown; note?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card)) throw new Error('card is required')
    const given = answersOf(answers)
    const extra = text(note)
    if (!given.length && !extra) throw new Error('Pick an answer or write a note')
    const { setting, token, keys, list, cards } = await ready(host)
    const shown = cards.get(card)
    if (!shown || shown.closed || !shown.asked.includes(setting.me)) throw new Error('That card is closed or not shared with you')
    if (shown.answers.some((x) => x.by === setting.me)) throw new Error('You already answered this card')
    const body: AnswerBody = { answers: given, ...(extra ? { note: extra } : {}) }
    const id = `answer-${card}-1-${setting.me}`
    const sealed = seal([Buffer.from(JSON.stringify(body))], readersOf(list, [shown.from, ...shown.asked]), aadOf(setting.group, id))
    const w = signWire<Extract<Wire, { kind: 'answer' }>>({ v: 1, kind: 'answer', group: setting.group, by: setting.me, at: now(), card, rev: 1, seal: sealed }, keys)
    return { sent: await send(host, setting, token, w) }
  },
}

/** The note that joins the user's own reply to a shared card, so the branch reads the circle's answers with it. */
async function sendNote(host: ExtensionHost, input: { kind: string; data?: unknown }) {
  if (input.kind !== 'board.message') return undefined
  const data = input.data as { from?: unknown; re?: unknown; dismissed?: unknown } | undefined
  if (data?.from !== 'user' || typeof data.re !== 'number' || data.dismissed) return undefined
  return noteForSend(host, data.re)
}

export default function circle(host: ExtensionHost) {
  host.need(MessagesApi)
  host.need(ConversationsApi)
  const state = stateOf(host)
  host.onOpen(async (opened) => {
    const current = (await host.projects()).find((p) => p.current)
    if (current) names = new Map(names).set(host.home, current.name)
    const setting = await settingOf(host)
    const { token } = await secretsOf(host)
    if (typeof setting === 'string' || !token || !setting.projects.includes(projectName(host))) return
    if (inPreview() && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(setting.relay)) return
    state.stop?.()
    state.stop = connect(host, setting, token)
    const stopMessages = every(15_000, () => void continueBranches(host, setting).catch((error: unknown) => host.notice(`Circle: ${(error as Error).message}`)), { unref: true })
    opened.defer(() => {
      stopMessages()
      state.stop?.()
      delete state.stop
    })
  })
  return defineExtension({
    name: 'circle',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        beforeInput: async (input) => {
          const note = await sendNote(host, input)
          if (!note) return undefined
          return { entries: [{ kind: 'circle.note', data: { text: note }, model: [{ role: 'user' as const, content: note, timestamp: Date.now() }] }] }
        },
      }),
    ],
  })
}
