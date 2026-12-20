import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension, GenerationTask, hook, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord, JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@/../../server/extensions.ts'
import type { ActionContext } from '@/../../server/actions.ts'
import { every, retryAfter } from '@/../../lib/timers.shared.ts'
import { imagesOf } from '@/../../lib/entries.shared.ts'
import { readSettings, updateSettings } from '@/../../lib/settings.ts'
import { CircleChanged } from './refs.ts'
import { Messages, MessagesApi } from '@/../../extensions/messages/api.ts'
import type { Message } from '@/../../extensions/messages/api.ts'
import { ConversationsApi } from '@/../../extensions/conversations/api.ts'
import { aadOf, fingerprint, memberChain, newKeys, open, seal, signatureOk, signWire } from './crypto.ts'
import type { Keys } from './crypto.ts'
import { CARD_ID, circleInput, idOf, parseAnswerBody, parseShareBody, parseWire, RULES, ruleMet } from './records.ts'
import type { Answer, AnswerBody, Github, Given, Member, Members, Rule, ShareBody, Wire } from './records.ts'

/**
 * Circle: "Ask the circle" on an answer card sends it, with a brief the asker reviewed, to every founder in the group
 * through an end-to-end encrypted relay. Each founder answers with the real card; the asking branch continues when the
 * asker's rule is met, with every answer in one input.
 */

const PING_MS = 30_000
const IMAGE_BYTES = 400 * 1024
const MAX_IMAGES = 3

/** The circle part of `~/.ultimate/settings.json`. `me`, `creator` and `creatorFingerprint` are set by signing in. */
type Setting = {
  relay: string
  group: string
  clientId: string
  github: string
  projects: string[]
  me?: string
  creator?: string
  creatorFingerprint?: string
}
type Joined = Setting & { me: string; creator: string; creatorFingerprint: string }
const joined = (s: Setting): s is Joined => !!(s.me && s.creator && s.creatorFingerprint)

const dataDir = (host: ExtensionHost) => join(host.userHome, '.ultimate/circle')
const settingsFile = (host: ExtensionHost) => join(host.userHome, '.ultimate/settings.json')

type Raw = { [k: string]: unknown }
const groupsOf = async (host: ExtensionHost) =>
  (((await readSettings(settingsFile(host))).circle as { groups?: { [group: string]: Raw } } | undefined)?.groups ?? {})

/** The group whose `projects` names this project, or undefined while it has none. */
async function settingOf(host: ExtensionHost): Promise<Setting | undefined> {
  const project = projectName(host)
  const entry = Object.entries(await groupsOf(host)).find(([, raw]) => Array.isArray(raw.projects) && raw.projects.includes(project))
  if (!entry) return undefined
  const [group, raw] = entry
  if (typeof raw.relay !== 'string' || typeof raw.clientId !== 'string') return undefined
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  return {
    relay: raw.relay.replace(/\/$/, ''),
    group,
    clientId: raw.clientId,
    github: (str(raw.github) ?? 'https://github.com').replace(/\/$/, ''),
    projects: (raw.projects as unknown[]).filter((p): p is string => typeof p === 'string'),
    ...(str(raw.me) ? { me: str(raw.me) } : {}),
    ...(str(raw.creator) ? { creator: str(raw.creator) } : {}),
    ...(str(raw.creatorFingerprint) ? { creatorFingerprint: str(raw.creatorFingerprint) } : {}),
  }
}
/** Changes group `group`'s entry; this project moves into it and out of any other group. */
const writeSetting = (host: ExtensionHost, group: string, change: (s: Raw) => void) =>
  updateSettings(settingsFile(host), (all) => {
    const project = projectName(host)
    const circle = { ...((all.circle as object | undefined) ?? {}) } as { groups?: { [g: string]: Raw } }
    const groups = { ...(circle.groups ?? {}) }
    for (const [name, raw] of Object.entries(groups))
      if (name !== group && Array.isArray(raw.projects)) groups[name] = { ...raw, projects: raw.projects.filter((p) => p !== project) }
    const entry = { ...(groups[group] ?? {}) }
    entry.projects = [...new Set([...((entry.projects as string[] | undefined) ?? []), project])]
    change(entry)
    groups[group] = entry
    all.circle = { ...circle, groups } as JsonObject
  })

const tokenFile = (host: ExtensionHost, group: string) => join(dataDir(host), `token-${group}`)

/** This person's relay token for `group` and his keys (`keys.json`), all mode 0600 in `~/.ultimate/circle/`. */
async function secretsOf(host: ExtensionHost, group?: string) {
  const token = group ? await readFile(tokenFile(host, group), 'utf8').then((t) => t.trim() || undefined, () => undefined) : undefined
  const keys = await readFile(join(dataDir(host), 'keys.json'), 'utf8').then((t) => JSON.parse(t) as Keys, () => undefined)
  return { token, keys }
}
async function keysOf(host: ExtensionHost) {
  const { keys } = await secretsOf(host)
  if (keys) return keys
  const made = newKeys()
  await mkdir(dataDir(host), { recursive: true, mode: 0o700 })
  await writeFile(join(dataDir(host), 'keys.json'), JSON.stringify(made, null, 2), { mode: 0o600 })
  return made
}

/** The invite code a co-founder pastes: where the relay is, which group, who made it and his key's fingerprint. */
type Invite = { relay: string; group: string; clientId: string; creator: string; creatorFingerprint: string; github?: string }
const inviteOf = (s: Joined): string =>
  Buffer.from(JSON.stringify({ relay: s.relay, group: s.group, clientId: s.clientId, creator: s.creator, creatorFingerprint: s.creatorFingerprint, ...(s.github !== 'https://github.com' ? { github: s.github } : {}) } satisfies Invite)).toString('base64url')
function parseInvite(code: string): Invite {
  let v: Invite
  try {
    v = JSON.parse(Buffer.from(code.trim(), 'base64url').toString('utf8')) as Invite
  } catch {
    throw new Error('That is not a circle invite code: copy the whole code from the person who invited you')
  }
  if (![v.relay, v.group, v.clientId, v.creator, v.creatorFingerprint].every((x) => typeof x === 'string' && x)) throw new Error('That invite code is incomplete: ask for a new one')
  if (!/^https?:\/\//.test(v.relay)) throw new Error('That invite code names no relay URL')
  return v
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
export type Person = { name: string; avatar?: string; fingerprint: string }
export type View = {
  /** `none`: no circle setting; `signin`: invited, waits for GitHub; `waiting`: signed in, waits for the creator's approval. */
  stage: 'none' | 'signin' | 'waiting' | 'member'
  /** With `none`: the groups this machine is in already, through other projects. */
  others?: string[]
  me?: string
  group?: string
  creator?: string
  invite?: string
  device?: { code: string; url: string }
  project: string
  enabled: boolean
  setup: string[]
  online: boolean
  fingerprint?: string
  projects?: string[]
  members: Person[]
  /** `newKey`: the person is a member already and asks to replace his key; approve only after he confirms it. */
  requests: (Person & { github: Github; newKey?: true })[]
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
  device?: { code: string; url: string }
  signingIn?: AbortController
}
const stateOf = (host: ExtensionHost) => host.resource<State>('circle.state', () => ({ records: new Map(), seq: 0, online: false, opened: new Map() }))

/** Everything the relay holds, checked: the member list, then each card and its answers. */
function derive(state: State, setting: Joined, keys: Keys) {
  const wrongId = [...state.records.values()].filter((r) => r.group === setting.group && r.id !== idOf(r))
  const all = [...state.records.values()].filter((r) => r.group === setting.group && r.id === idOf(r))
  const lists = all.filter((r): r is Extract<Wire, { kind: 'members' }> => r.kind === 'members')
  const { list, refused } = memberChain(lists, setting.creator, setting.creatorFingerprint)
  refused.push(...wrongId.map((r) => ({ id: r.id, why: 'its id does not match its contents' })))
  const cards = new Map<string, CardView>()
  if (!list) return { list, cards, refused, joins: [] as Extract<Wire, { kind: 'join' }>[] }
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
  const joins = all.filter((r): r is Extract<Wire, { kind: 'join' }> => r.kind === 'join' && !!r.github && r.github.login === r.by && signatureOk(r, r.sign))
  return { list, cards, refused, joins }
}

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const inPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)

let names = new Map<string, string>()
const projectName = (host: ExtensionHost) => names.get(host.home) ?? basename(host.projectRoot)

async function view(host: ExtensionHost): Promise<View> {
  const project = projectName(host)
  const state = stateOf(host)
  const base = { project, enabled: false, online: state.online, setup: [] as string[], members: [], requests: [], incoming: [], outgoing: {}, refused: [] }
  const setting = await settingOf(host)
  if (!setting) return { ...base, stage: 'none', others: Object.keys(await groupsOf(host)) }
  const { token, keys } = await secretsOf(host, setting.group)
  const signedIn = { group: setting.group, ...(state.device ? { device: state.device } : {}), ...(state.error ? { setup: [state.error] } : {}) }
  if (!joined(setting) || !token || !keys) return { ...base, ...signedIn, stage: 'signin' }
  const { list, cards, refused, joins } = derive(state, setting, keys)
  const avatarOf = (name: string) => joins.findLast((j) => j.by === name)?.github?.avatar
  const person = (m: Member): Person => {
    const avatar = m.avatar ?? avatarOf(m.name)
    return { name: m.name, fingerprint: fingerprint(m), ...(avatar ? { avatar } : {}) }
  }
  const member = !!list?.members.some((m) => m.name === setting.me && m.sign === keys.sign)
  const setup = [...(state.error ? [state.error] : [])]
  if (!list && state.online && setting.me !== setting.creator) setup.push(`No member list from @${setting.creator} matches the invite yet`)
  const common = {
    ...base,
    me: setting.me,
    group: setting.group,
    creator: setting.creator,
    online: state.online,
    fingerprint: fingerprint(keys),
    projects: setting.projects,
    members: (list?.members ?? []).map(person),
    setup,
    refused,
    ...(setting.me === setting.creator ? { invite: inviteOf(setting) } : {}),
  }
  const requests = setting.me === setting.creator
    ? joins
        .filter((j) => !list?.members.some((m) => m.name === j.by && m.sign === j.sign))
        .map((j) => ({ name: j.by, fingerprint: fingerprint(j), avatar: j.github!.avatar, github: j.github!, ...(list?.members.some((m) => m.name === j.by) ? { newKey: true as const } : {}) }))
    : []
  if (!member) return { ...common, stage: 'waiting', requests }
  const local = await readLocal(host)
  const enabled = setting.projects.includes(project)
  const first = setting.projects[0] === project
  const incoming = [...cards.values()]
    .filter((c) => c.from !== setting.me && !c.closed && (c.body.project === project || first || !enabled))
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
  return { ...common, stage: 'member', enabled, requests, incoming, outgoing }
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
async function post(setting: Joined, token: string, w: Wire): Promise<boolean> {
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

async function send(host: ExtensionHost, setting: Joined, token: string, w: Wire) {
  const sent = await post(setting, token, w)
  const local = await readLocal(host)
  if (!sent) local.pending.push(w)
  await writeLocal(host, local)
  return sent
}

async function flush(host: ExtensionHost, setting: Joined, token: string) {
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

/** (Re)opens the relay connection, in the projects the setting names and, in a preview, only to a local relay. */
function reconnect(host: ExtensionHost, setting: Joined, token: string) {
  const state = stateOf(host)
  state.stop?.()
  delete state.stop
  if (!setting.projects.includes(projectName(host))) return
  if (inPreview() && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(setting.relay)) return
  state.stop = connect(host, setting, token)
}

/** One live WebSocket to the group's mailbox: catch up from the last record seen, then get each new one at once. */
function connect(host: ExtensionHost, setting: Joined, token: string) {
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
      if (event.code === 4001) {
        state.error = `@${setting.creator} removed you from the circle ${setting.group}`
        closed = true
      }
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
async function continueBranches(host: ExtensionHost, setting: Joined) {
  const { token, keys } = await secretsOf(host, setting.group)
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
    await send(host, setting, token, signWire<Extract<Wire, { kind: 'closed' }>>({ v: 1, kind: 'closed', group: setting.group, by: setting.me, at: now(), card: s.card, reason }, keys))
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
  const { keys } = await secretsOf(host, setting?.group)
  if (!setting || !joined(setting) || !keys) return undefined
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
  const { token, keys } = await secretsOf(host, setting?.group)
  if (!setting || !joined(setting) || !token || !keys) throw new Error('Join the circle first: Settings → Circle')
  const { list, cards, joins } = derive(stateOf(host), setting, keys)
  if (!list) throw new Error(`No verified member list yet from @${setting.creator}`)
  return { setting, token, keys, list, cards, joins }
}

async function openMessage(host: ExtensionHost, messageId: unknown) {
  if (typeof messageId !== 'number') throw new Error('messageId is required')
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const message = log?.messages.find((m) => m.id === messageId)
  if (!message || message.to !== 'user' || message.state !== 'delivered' || !message.reply || !message.questions?.length)
    throw new Error('That card no longer waits for an answer')
  return message
}

/** GitHub's device flow, then a relay token for that login; posts this person's signed join request. */
async function signIn(host: ExtensionHost, setting: Setting) {
  const state = stateOf(host)
  state.signingIn?.abort()
  const abort = new AbortController()
  state.signingIn = abort
  const form = (url: string, body: { [k: string]: string }) =>
    fetch(url, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal }).then(
      async (r) => (await r.json()) as { [k: string]: string | number },
    )
  const start = await form(`${setting.github}/login/device/code`, { client_id: setting.clientId, scope: '' })
  if (typeof start.device_code !== 'string') throw new Error(`GitHub refused the sign-in: ${String(start.error_description ?? start.error ?? 'check the client id and that device flow is on')}`)
  state.device = { code: String(start.user_code), url: String(start.verification_uri) }
  delete state.error
  await changed(host, setting.group)
  const finish = async () => {
    let wait = Number(start.interval ?? 5) * 1000
    const until = Date.now() + Number(start.expires_in ?? 900) * 1000
    while (Date.now() < until) {
      await new Promise((resolve) => retryAfter(wait, () => resolve(undefined), { unref: true }))
      if (abort.signal.aborted) return
      const got = await form(`${setting.github}/login/oauth/access_token`, { client_id: setting.clientId, device_code: String(start.device_code), grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
      if (got.error === 'authorization_pending') continue
      if (got.error === 'slow_down') {
        wait += 5000
        continue
      }
      if (typeof got.access_token !== 'string') throw new Error(`GitHub did not sign you in: ${String(got.error_description ?? got.error)}`)
      return relaySession(host, setting, got.access_token)
    }
    throw new Error('The GitHub code expired: press Sign in with GitHub again')
  }
  void finish()
    .catch((error: unknown) => {
      if (!abort.signal.aborted) state.error = (error as Error).message
    })
    .finally(() => {
      delete state.device
      if (state.signingIn === abort) delete state.signingIn
      void changed(host, setting.group)
    })
}

async function relaySession(host: ExtensionHost, setting: Setting, githubToken: string) {
  const response = await fetch(`${setting.relay}/g/${setting.group}/session`, { method: 'POST', body: JSON.stringify({ githubToken }) })
  const got = (await response.json().catch(() => ({}))) as { token?: string; login?: string; creator?: boolean; error?: string }
  if (!response.ok || !got.token || !got.login) throw new Error(got.error ?? `The relay answered ${response.status}`)
  if (setting.creator && got.creator && setting.creator !== got.login) throw new Error('The relay names another creator than your invite')
  const keys = await keysOf(host)
  await mkdir(dataDir(host), { recursive: true, mode: 0o700 })
  await writeFile(tokenFile(host, setting.group), got.token, { mode: 0o600 })
  await writeSetting(host, setting.group, (c) => {
    c.me = got.login
    if (got.creator) Object.assign(c, { creator: got.login, creatorFingerprint: fingerprint(keys) })
  })
  const fresh = joinedSetting(await settingOf(host))
  const request = signWire<Extract<Wire, { kind: 'join' }>>({ v: 1, kind: 'join', group: fresh.group, by: fresh.me, at: now(), sign: keys.sign, box: keys.box }, keys)
  await post(fresh, got.token, request)
  if (got.creator && ![...stateOf(host).records.values()].some((r) => r.kind === 'members' && r.group === fresh.group)) {
    const list = signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: fresh.group, by: fresh.me, at: now(), list: { version: 1, creator: fresh.me, members: [{ name: fresh.me, sign: keys.sign, box: keys.box }] } }, keys)
    await post(fresh, got.token, list)
  }
  reconnect(host, fresh, got.token)
}

const joinedSetting = (s: Setting | undefined): Joined => {
  if (!s || !joined(s)) throw new Error('The circle setting is incomplete: join again from Settings → Circle')
  return s
}

const text = (v: unknown, max = 6000) => (typeof v === 'string' && v.length <= max ? v.trim() : undefined)
const answersOf = (v: unknown): Answer[] =>
  Array.isArray(v) ? v.filter((a): a is Answer => a && typeof a.question === 'string' && (typeof a.answer === 'string' || Array.isArray(a.answer))) : []
const readersOf = (list: Members, names: string[]): Member[] => list.members.filter((m) => names.includes(m.name))

export const actions = {
  async state(_args: unknown, ctx: ActionContext) {
    return view(ctx.host)
  },
  /** `{ relay, group, clientId }`: starts a new circle that this person creates; sign in next. */
  async create(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { relay, group, clientId } = (args ?? {}) as { [k: string]: unknown }
    if (typeof relay !== 'string' || !/^https?:\/\/\S+$/.test(relay.trim())) throw new Error('The relay URL starts with https://')
    if (typeof group !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(group.trim())) throw new Error('The group name uses lowercase letters, digits and dashes')
    if (typeof clientId !== 'string' || !clientId.trim()) throw new Error('The GitHub OAuth App client id is required')
    if ((await groupsOf(ctx.host))[group.trim()]) throw new Error(`A circle named ${group.trim()} exists on this machine: join it, or pick another name`)
    await writeSetting(ctx.host, group.trim(), (c) => Object.assign(c, { relay: relay.trim(), clientId: clientId.trim() }))
    return view(ctx.host)
  },
  /** `{ group }`: this project uses a circle this machine is in already, through another project. */
  async attach(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const group = String((args as { group?: unknown } | null)?.group ?? '')
    if (!(await groupsOf(ctx.host))[group]) throw new Error(`This machine has no circle named ${group}`)
    await writeSetting(ctx.host, group, () => undefined)
    const setting = joinedSetting(await settingOf(ctx.host))
    const { token } = await secretsOf(ctx.host, group)
    if (token) reconnect(ctx.host, setting, token)
    return view(ctx.host)
  },
  /** `{ code }`: joins the circle an invite code names; sign in next. */
  async join(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { group, ...invite } = parseInvite(String((args as { code?: unknown } | null)?.code ?? ''))
    await writeSetting(ctx.host, group, (c) => {
      if (c.me && c.creator !== invite.creator) throw new Error(`This machine is already in a circle named ${group} made by @${String(c.creator)}`)
      Object.assign(c, invite)
    })
    return view(ctx.host)
  },
  /** Starts GitHub's device flow; the view shows the code until GitHub confirms, then this person is signed in. */
  async signin(_args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const setting = await settingOf(ctx.host)
    if (!setting) throw new Error('Paste an invite code or start a circle first')
    await signIn(ctx.host, setting)
    return view(ctx.host)
  },
  /** `{ login }`: the creator lets a GitHub login sign in to the relay. */
  async invite(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const login = String((args as { login?: unknown } | null)?.login ?? '').trim().replace(/^@/, '').toLowerCase()
    const { setting, token } = await ready(ctx.host)
    if (setting.me !== setting.creator) throw new Error(`Only @${setting.creator} invites`)
    const response = await fetch(`${setting.relay}/g/${setting.group}/invites`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ login }) })
    if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `The relay answered ${response.status}`)
    return { invited: login, code: inviteOf(setting) }
  },
  /** `{ name, approve }`: the creator adds a signed-in person to the member list (a new signed version), or not. */
  async approve(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { name } = (args ?? {}) as { name?: unknown }
    const { setting, token, keys, list, joins } = await ready(ctx.host)
    if (setting.me !== setting.creator) throw new Error(`Only @${setting.creator} approves members`)
    const join = joins.findLast((j) => j.by === name)
    if (!join) throw new Error(`No sign-in from ${String(name)} waits`)
    const members = [...list.members.filter((m) => m.name !== join.by), { name: join.by, sign: join.sign, box: join.box, avatar: join.github!.avatar }]
    const w = signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: setting.group, by: setting.me, at: now(), list: { version: list.version + 1, creator: setting.creator, members } }, keys)
    if (!(await post(setting, token, w))) throw new Error('The relay is out of reach; approve again when it is back')
    stateOf(ctx.host).records.set(w.id, w)
    await changed(ctx.host, setting.group)
    return view(ctx.host)
  },
  /** `{ name }`: the creator signs a member list without `name`, then the relay deletes his token and invite. */
  async remove(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { name } = (args ?? {}) as { name?: unknown }
    const { setting, token, keys, list } = await ready(ctx.host)
    if (setting.me !== setting.creator) throw new Error(`Only @${setting.creator} removes members`)
    if (name === setting.creator) throw new Error('The creator cannot remove himself')
    if (!list.members.some((m) => m.name === name)) throw new Error(`${String(name)} is not a member`)
    const w = signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: setting.group, by: setting.me, at: now(), list: { version: list.version + 1, creator: setting.creator, members: list.members.filter((m) => m.name !== name) } }, keys)
    if (!(await post(setting, token, w))) throw new Error('The relay is out of reach; remove again when it is back')
    stateOf(ctx.host).records.set(w.id, w)
    const response = await fetch(`${setting.relay}/g/${setting.group}/revoke`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ login: name }) })
    if (!response.ok) throw new Error(`${String(name)} is off the member list, but the relay kept his token: ${((await response.json().catch(() => ({}))) as { error?: string }).error ?? response.status}. Press Remove again`)
    await changed(ctx.host, setting.group)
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
    const card = `c-${randomBytes(12).toString('hex')}`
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
    const { token } = await secretsOf(host, setting?.group)
    if (setting && joined(setting) && token) reconnect(host, setting, token)
    const stopMessages = every(15_000, () => {
      void settingOf(host).then((s) => (s && joined(s) && stateOf(host).stop ? continueBranches(host, s) : undefined)).catch((error: unknown) => host.notice(`Circle: ${(error as Error).message}`))
    }, { unref: true })
    opened.defer(() => {
      stopMessages()
      state.signingIn?.abort()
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
