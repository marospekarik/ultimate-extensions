import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension, GenerationTask, hook, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord, JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@/../../server/extensions.ts'
import type { ActionContext } from '@/../../server/actions.ts'
import { every, retryAfter } from '@/../../lib/timers.shared.ts'
import { imagesOf } from '@/../../lib/entries.shared.ts'
import { readSettings, updateSettings } from '@/../../lib/settings.ts'
import { updateJson, writeTextAtomically } from '@/../../lib/json-file.ts'
import { isMissing } from '@/../../lib/errors.shared.ts'
import { acquireLock } from '@/../../lib/lock.ts'
import { CircleChanged } from './refs.ts'
import { inviteCode, parseInvite } from './invite.ts'
import { Messages, MessagesApi } from '@/../../extensions/messages/api.ts'
import type { Message } from '@/../../extensions/messages/api.ts'
import { ConversationsApi } from '@/../../extensions/conversations/api.ts'
import { Standing as StandingAgents } from '@/../../extensions/subagents/api.ts'
import { aadOf, fingerprint, memberChain, newKeys, open, seal, signatureOk, signWire } from './crypto.ts'
import type { Keys } from './crypto.ts'
import { answersWrong, BRIEF_MAX, CARD_ID, NAME, circleInput, deviceUrlOk, DUE_MAX_DAYS, endOf, GROUP, hubOwner, idOf, limited, NOTE_MAX, parseAnswerBody, parseShareBody, parseWire, relayOk, RULES, signedBytes } from './records.ts'
import type { Answer, AnswerBody, End, Github, Given, Member, Members, Release, Rule, ShareBody, Wire } from './records.ts'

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
  /** Per project: the standing agents whose cards go to the circle with no press, how many a day, and their deadline. */
  hubs: { [project: string]: Hub }
}
export type Hub = { agents: string[]; perDay: number; dueHours: number }
const HUB_DEFAULT = { perDay: 5, dueHours: 72 }
/** A project's hub on the relay: a hash, so the relay does not see the project name. */
const slotOf = (group: string, project: string) => createHash('sha256').update(`circle hub/${group}/${project}`).digest('hex').slice(0, 16)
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
    github: githubOf(raw.github),
    projects: (raw.projects as unknown[]).filter((p): p is string => typeof p === 'string'),
    ...(str(raw.me) ? { me: str(raw.me) } : {}),
    ...(str(raw.creator) ? { creator: str(raw.creator) } : {}),
    ...(str(raw.creatorFingerprint) ? { creatorFingerprint: str(raw.creatorFingerprint) } : {}),
    hubs: (raw.hubs && typeof raw.hubs === 'object' ? raw.hubs : {}) as Setting['hubs'],
  }
}
/** GitHub, or a fake one on this machine that a test names in settings (never in an invite code). */
const githubOf = (v: unknown) => {
  const url = typeof v === 'string' && v ? v.replace(/\/$/, '') : 'https://github.com'
  if (url !== 'https://github.com' && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error(`Circle's github setting ${url} is neither https://github.com nor a test server on this machine: remove it from ~/.ultimate/settings.json`)
  return url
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

const tokenFile = (host: ExtensionHost, group: string) => {
  if (!GROUP.test(group)) throw new Error(`The circle group name ${JSON.stringify(group)} is invalid: remove it from ~/.ultimate/settings.json and join again`)
  return join(dataDir(host), `token-${group}`)
}

/** A file in `~/.ultimate/circle/`, or undefined when it does not exist; any other failure names the file. */
const readSecret = (path: string) =>
  readFile(path, 'utf8').catch((error: unknown) => {
    if (isMissing(error)) return undefined
    throw new Error(`Circle cannot read ${path}: ${(error as Error).message}. Fix its permissions or restore it`, { cause: error })
  })
const keysFile = (host: ExtensionHost) => join(dataDir(host), 'keys.json')
async function readKeys(host: ExtensionHost): Promise<Keys | undefined> {
  const text = await readSecret(keysFile(host))
  if (text === undefined) return undefined
  try {
    const keys = JSON.parse(text) as Keys
    if ([keys.sign, keys.box, keys.signPrivate, keys.boxPrivate].every((k) => typeof k === 'string' && k)) return keys
  } catch {}
  throw new Error(`${keysFile(host)} is damaged. Restore it from a backup; if it is lost, move it away and join the circle again with a new key`)
}

/** This person's relay token for `group` and his keys (`keys.json`), all mode 0600 in `~/.ultimate/circle/`. */
async function secretsOf(host: ExtensionHost, group?: string) {
  const token = group ? (await readSecret(tokenFile(host, group)))?.trim() || undefined : undefined
  return { token, keys: await readKeys(host) }
}
/** My keys, made once: a lock keeps two projects that sign in at the same time from making two pairs. */
async function keysOf(host: ExtensionHost) {
  const have = await readKeys(host)
  if (have) return have
  await mkdir(dataDir(host), { recursive: true, mode: 0o700 })
  const lock = await acquireLock(join(dataDir(host), 'keys.lock'), { pid: process.pid }, 30_000)
  try {
    const raced = await readKeys(host)
    if (raced) return raced
    const made = newKeys()
    await writeTextAtomically(keysFile(host), JSON.stringify(made, null, 2), { mode: 0o600 })
    return made
  } finally {
    await lock.close()
  }
}

const inviteOf = (s: Joined): string => inviteCode(s)

/** `auto`: the branch got the circle's answers already. `agent`: a hub agent's card that went with no press. */
type Shared = { card: string; at: string; rule: Rule; asked: string[]; auto?: true; closed?: true; agent?: true }
/** `held`: agent cards over the day's limit, by message id, that stay with the owner only. */
type Local = { shared: { [messageId: string]: Shared }; pending: Wire[]; held: number[] }

const localFile = (host: ExtensionHost) => join(host.home, 'circle.json')
async function readLocalAt(path: string): Promise<Local> {
  const text = await readSecret(path)
  if (text === undefined) return { shared: {}, pending: [], held: [] }
  try {
    const read = JSON.parse(text) as Partial<Local>
    return { shared: read.shared ?? {}, pending: read.pending ?? [], held: read.held ?? [] }
  } catch {
    throw new Error(`${path} is damaged: it holds the circle's outbox. Restore it, or move it away to start with an empty outbox`)
  }
}
const readLocal = (host: ExtensionHost) => readLocalAt(localFile(host))
/** One read-change-write of `circle.json`, atomic and in turn with every other change in this process. */
const updateLocal = (host: ExtensionHost, change: (local: Local) => void) => updateJson(localFile(host), readLocalAt, change)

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
  release?: { how: Release; by: string; at: string }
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
  /** This project's hub setting, and the standing agents it can name. */
  hub?: Hub
  /** Whose machine runs this project's hub, from the relay; only his hub agents' cards count. */
  hubOwner?: { name: string; at: string }
  standing: string[]
}

type State = {
  records: Map<string, Wire>
  seq: number
  online: boolean
  error?: string
  socket?: WebSocket
  opened: Map<string, Buffer[]>
  /** The outbox flush under way; the next one waits for it. */
  flushing: Promise<void>
  /** The continueBranches run under way, so the 15 s timer and `settle` never run two at once. */
  continuing?: Promise<void>
  stop?: () => void
  device?: { code: string; url: string }
  signingIn?: AbortController
}
const stateOf = (host: ExtensionHost) => host.resource<State>('circle.state', () => ({ records: new Map(), seq: 0, online: false, opened: new Map(), flushing: Promise.resolve() }))

/** Everything the relay holds, checked: the member list, then each card and its answers. */
function derive(state: State, setting: Joined, keys: Keys) {
  const wrongId = [...state.records.values()].filter((r) => r.group === setting.group && r.id !== idOf(r))
  const all = [...state.records.values()].filter((r) => r.group === setting.group && r.id === idOf(r))
  const lists = all.filter((r): r is Extract<Wire, { kind: 'members' }> => r.kind === 'members')
  const { list, refused } = memberChain(lists, setting.creator, setting.creatorFingerprint)
  refused.push(...wrongId.map((r) => ({ id: r.id, why: 'its id does not match its contents' })))
  const cards = new Map<string, CardView>()
  const hubs: Extract<Wire, { kind: 'hub' }>[] = []
  if (!list) return { list, cards, refused, hubs, joins: [] as Extract<Wire, { kind: 'join' }>[] }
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
  for (const r of all) if (r.kind === 'hub' && check(r, () => undefined)) hubs.push(r)
  for (const r of all) {
    if (r.kind !== 'share' || !check(r, () => (r.rev !== 1 ? 'an unknown revision' : undefined))) continue
    if (!r.to.includes(setting.me) && r.by !== setting.me) continue
    try {
      const [first, ...images] = openIt(r)
      const body = parseShareBody(first!.toString('utf8'))
      if (!body) throw new Error('not a circle card')
      const owner = body.auto && hubOwner(hubs, slotOf(setting.group, body.project), r.at)?.owner
      if (body.auto && owner !== r.by) throw new Error(`an agent card from ${r.by}, but ${owner ? `@${owner}` : 'nobody'} runs the ${body.project} hub`)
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
        const wrong = answersWrong(card.body.questions, body.answers)
        if (wrong) throw new Error(wrong)
        card.answers.push({ by: r.by, answers: body.answers, ...(body.note ? { note: body.note } : {}), ...(body.abstain ? { abstain: true as const } : {}), at: r.at })
      } catch (error) {
        refused.push({ id: r.id, why: `cannot open it: ${(error as Error).message}` })
      }
    }
    if (r.kind === 'closed') {
      const card = cards.get(r.card)
      if (card && check(r, () => (r.by !== card.from ? `only ${card.from} closes it` : undefined))) card.closed = r.reason
    }
    if (r.kind === 'release') {
      const card = cards.get(r.card)
      if (card && check(r, () => (r.by !== card.from && !card.asked.includes(r.by) ? `${r.by} was not asked` : card.closed ? 'the card was closed' : undefined))) card.release = { how: r.how, by: r.by, at: r.at }
    }
  }
  const joins = all.filter((r): r is Extract<Wire, { kind: 'join' }> => r.kind === 'join' && !!r.github && r.github.login === r.by && signatureOk(r, r.sign))
  return { list, cards, refused, joins, hubs }
}

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const inPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)

let names = new Map<string, string>()
const projectName = (host: ExtensionHost) => names.get(host.home) ?? basename(host.projectRoot)

async function view(host: ExtensionHost): Promise<View> {
  const project = projectName(host)
  const state = stateOf(host)
  const base = { project, enabled: false, online: state.online, setup: [] as string[], members: [], requests: [], incoming: [], outgoing: {}, refused: [], standing: [] as string[] }
  const setting = await settingOf(host)
  if (!setting) return { ...base, stage: 'none', others: Object.keys(await groupsOf(host)) }
  const { token, keys } = await secretsOf(host, setting.group)
  const signedIn = { group: setting.group, ...(state.device ? { device: state.device } : {}), ...(state.error ? { setup: [state.error] } : {}) }
  if (!joined(setting) || !token || !keys) return { ...base, ...signedIn, stage: 'signin' }
  const local = await readLocal(host)
  const waitingShares = local.pending.filter((w) => w.kind === 'share' && !state.records.has(w.id)).map((w) => [w.id, w] as const)
  const { list, cards, refused, joins, hubs } = derive({ ...state, records: new Map([...state.records, ...waitingShares]) }, setting, keys)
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
        .filter((j) => j === joins.findLast((x) => x.by === j.by) && !list?.members.some((m) => m.name === j.by && m.sign === j.sign) && !removedSince(state, setting.group, j))
        .map((j) => ({ name: j.by, fingerprint: fingerprint(j), avatar: j.github!.avatar, github: j.github!, ...(list?.members.some((m) => m.name === j.by) ? { newKey: true as const } : {}) }))
    : []
  if (!member) return { ...common, stage: 'waiting', requests }
  const enabled = setting.projects.includes(project)
  const first = setting.projects[0] === project
  const incoming = [...cards.values()]
    .filter((c) => (c.from !== setting.me || (c.body.auto && c.asked.includes(setting.me))) && !c.closed && !c.release && (c.body.project === project || first || !enabled))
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
  const standing = Object.keys((await host.harness().snapshot(StandingAgents, ROOT_CONVERSATION_ID, context)) ?? {})
  const hub = setting.hubs[project]
  const runs = hubOwner(hubs, slotOf(setting.group, project))
  return { ...common, stage: 'member', enabled, requests, incoming, outgoing, standing, ...(hub ? { hub } : {}), ...(runs ? { hubOwner: { name: runs.owner, at: runs.at } } : {}) }
}

/** Whether the creator removed `j.by` after `j` was asked: a list since then drops him from the one before. */
function removedSince(state: State, group: string, j: Wire) {
  const lists = [...state.records.values()].filter((r): r is Extract<Wire, { kind: 'members' }> => r.kind === 'members' && r.group === group)
  return lists.some((l) => l.at >= j.at && !l.list.members.some((m) => m.name === j.by) && lists.some((p) => p.list.version === l.list.version - 1 && p.list.members.some((m) => m.name === j.by)))
}

/** My answer while it waits in the outbox, so the card shows it as given. */
function pendingAnswer(local: Local, card: string, me: string, state: State, keys: Keys, group: string): Given | undefined {
  const w = local.pending.find((p) => p.kind === 'answer' && p.card === card && p.by === me) as Extract<Wire, { kind: 'answer' }> | undefined
  if (!w) return undefined
  const body = parseAnswerBody(open(w.seal, me, keys, aadOf(group, w.id))[0]!.toString('utf8'))
  return body && { by: me, answers: body.answers, ...(body.note ? { note: body.note } : {}), at: w.at }
}

// ---------- the relay connection ----------

/** POSTs `w` to the relay; `false` when the relay is out of reach. The same record already there counts as sent. */
async function post(setting: Joined, token: string, w: Wire): Promise<boolean> {
  const response = await fetch(`${setting.relay}/g/${setting.group}/records`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(w),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => undefined)
  if (!response) return false
  if (response.ok) return true
  const got = (await response.json().catch(() => ({}))) as { error?: string; sig?: string }
  if (response.status === 409 && (got.sig === w.sig || w.kind === 'join' || w.kind === 'closed')) return true
  if (response.status === 409 && w.kind === 'release') throw new Error('Another member released this card first')
  if (response.status === 409 && w.kind === 'hub') throw new Error('Another founder took over this hub first: open Settings → Circle to see who runs it')
  if (response.status === 409) throw new Error(`The relay already holds a different ${w.id}: open Settings → Circle to see the current state, then try again`)
  if (response.status >= 500) return false
  throw new Error(`The relay refused ${w.id}: ${got.error ?? `HTTP ${response.status}`}`)
}

/**
 * Puts `w` in the outbox together with `record` (one atomic write), then sends the outbox. True when `w` reached the
 * relay; false when it waits for the relay. A refusal takes `w` out again, undoes `record` and throws.
 */
async function send(host: ExtensionHost, setting: Joined, token: string, w: Wire, record?: (local: Local) => void) {
  await updateLocal(host, (local) => {
    record?.(local)
    if (!local.pending.some((p) => p.id === w.id)) local.pending.push(w)
  })
  const { sent, refused } = await flush(host, setting, token)
  const error = refused.get(w.id)
  if (error) throw error
  return sent.has(w.id)
}

/** Sends the outbox in turn with any other flush in this process; a refused share also frees its card to be asked again. */
function flush(host: ExtensionHost, setting: Joined, token: string) {
  const state = stateOf(host)
  const run = state.flushing.then(async () => {
    const sent = new Set<string>()
    const refused = new Map<string, Error>()
    for (const w of (await readLocal(host)).pending) {
      try {
        if (await post(setting, token, w)) sent.add(w.id)
      } catch (error) {
        refused.set(w.id, error as Error)
      }
    }
    if (!sent.size && !refused.size) return { sent, refused }
    await updateLocal(host, (local) => {
      for (const w of local.pending) if (sent.has(w.id)) state.records.set(w.id, w)
      local.pending = local.pending.filter((p) => !sent.has(p.id) && !refused.has(p.id))
      for (const [id, s] of Object.entries(local.shared)) if (refused.has(`share-${s.card}-1`)) delete local.shared[id]
    })
    return { sent, refused }
  })
  state.flushing = run.then(() => undefined, () => undefined)
  return run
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
      for (const [id, error] of (await flush(host, setting, token)).refused) host.notice(`Circle: dropped ${id} from the outbox: ${error.message}`)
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

/** Each of my shared cards whose rule is met answers its message with every answer; a card no longer open closes. One run at a time. */
export function continueBranches(host: ExtensionHost, setting: Joined) {
  const state = stateOf(host)
  state.continuing ??= continueOnce(host, setting).finally(() => delete state.continuing)
  return state.continuing
}
async function continueOnce(host: ExtensionHost, setting: Joined) {
  const { token, keys } = await secretsOf(host, setting.group)
  if (!token || !keys) return
  const derived = derive(stateOf(host), setting, keys)
  const { cards, list } = derived
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const owner = hubOwner(derived.hubs, slotOf(setting.group, projectName(host)))?.owner
  if (list && owner === setting.me) await shareAgentCards(host, setting, token, keys, list, log?.messages ?? [])
  const local = await readLocal(host)
  for (const [id, s] of Object.entries(local.shared)) {
    if (s.closed) continue
    const card = cards.get(s.card)
    const message = log?.messages.find((m) => m.id === Number(id))
    const waiting = message?.state === 'delivered'
    const asked = s.asked.filter((n) => list?.members.some((m) => m.name === n))
    const end = card && endOf(card, s.rule, asked, now())
    if (waiting && card && end) {
      await updateLocal(host, (l) => {
        if (l.shared[id]) l.shared[id].auto = true
      })
      const text = inputFor(Number(id), card, { ...s, asked }, end)
      await host.need(MessagesApi).answer(Number(id), text, context).catch((error: unknown) => {
        if (!/no longer open/.test((error as Error).message)) throw error
      })
    } else if (waiting || !card) continue
    const reason = message?.state === 'dismissed' || card?.release?.how === 'withdraw' ? 'withdrawn' : 'answered'
    const closed = signWire<Extract<Wire, { kind: 'closed' }>>({ v: 1, kind: 'closed', group: setting.group, by: setting.me, at: now(), card: s.card, reason }, keys)
    await send(host, setting, token, closed, (l) => {
      if (l.shared[id]) l.shared[id].closed = true
    })
  }
}

/**
 * The open cards of this project's hub agents go to the circle with no press: every member is asked, the owner too,
 * and the card says which agent sent it. Over the day's limit a card stays with the owner, with a notice.
 */
async function shareAgentCards(host: ExtensionHost, setting: Joined, token: string, keys: Keys, list: Members, messages: Message[]) {
  const hub = setting.hubs[projectName(host)]
  if (!hub?.agents.length || !setting.projects.includes(projectName(host))) return
  const standing = (await host.harness().snapshot(StandingAgents, ROOT_CONVERSATION_ID, context)) ?? {}
  const agentOf = new Map(hub.agents.flatMap((name) => (standing[name] === undefined ? [] : [[standing[name], name] as const])))
  const local = await readLocal(host)
  const since = new Date(Date.now() - 24 * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z')
  let today = Object.values(local.shared).filter((s) => s.agent && s.at >= since).length
  for (const message of messages) {
    const agent = typeof message.from === 'number' ? agentOf.get(message.from) : undefined
    if (!agent || message.to !== 'user' || message.state !== 'delivered' || !message.reply || !message.questions?.length) continue
    if (local.shared[String(message.id)] || local.held.includes(message.id)) continue
    if (today >= hub.perDay) {
      await updateLocal(host, (l) => void l.held.push(message.id))
      host.notice(`Circle: @${agent} asked more than ${hub.perDay} cards today; message ${message.id} stays with you. Press Ask the circle to send it`)
      continue
    }
    const due = new Date(Date.now() + hub.dueHours * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z')
    const brief = `@${agent} in ${projectName(host)} sent this card by itself. No person reviewed it.`
    await shareCard(host, { setting, token, keys, list }, message, { picks: [], brief, rule: 'all', asked: list.members.map((m) => m.name), auto: { agent, conversation: message.from as number }, due })
    today++
  }
}

function inputFor(messageId: number, card: CardView, s: Shared, end: End) {
  const asker: Given = { by: `${card.from} (asked)`, answers: card.body.picks, ...(card.body.note ? { note: card.body.note } : {}), at: card.at }
  return circleInput({
    messageId,
    questions: card.body.questions,
    rule: s.rule,
    asked: s.asked,
    given: [...(card.body.picks.length ? [asker] : []), ...card.answers],
    refused: [],
    end,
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
  return card && inputFor(re, { ...card, body: { ...card.body, picks: [] } }, s, { how: 'user' })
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

/** Seals open card `message` for `opts.asked` and the asker, sends it and records it as shared. */
async function shareCard(
  host: ExtensionHost,
  { setting, token, keys, list }: { setting: Joined; token: string; keys: Keys; list: Members },
  message: Message,
  opts: { picks: Answer[]; note?: string; brief: string; rule: Rule; asked: string[]; auto?: ShareBody['auto']; due?: string },
) {
  if ((await readLocal(host)).shared[String(message.id)]) throw new Error('This card is already with the circle')
  const card = `c-${randomBytes(12).toString('hex')}`
  const { images, dropped } = await imagesFor(host, message)
  const conversation = host.conversations().find((c) => c.id === message.from)
  const body: ShareBody = {
    project: projectName(host),
    branch: `#${String(message.from)}${conversation?.title ? ` ${conversation.title}` : ''}`,
    text: message.text,
    questions: message.questions ?? [],
    picks: opts.picks,
    ...(opts.note ? { note: opts.note } : {}),
    brief: opts.brief,
    rule: opts.rule,
    ...(dropped.length ? { dropped } : {}),
    ...(opts.auto ? { auto: opts.auto } : {}),
    ...(opts.due ? { due: opts.due } : {}),
  }
  const id = `share-${card}-1`
  const sealed = seal([Buffer.from(JSON.stringify(body)), ...images], readersOf(list, [setting.me, ...opts.asked]), aadOf(setting.group, id))
  const w = signWire<Extract<Wire, { kind: 'share' }>>({ v: 1, kind: 'share', group: setting.group, by: setting.me, at: now(), card, rev: 1, to: opts.asked, seal: sealed }, keys)
  const sent = await send(host, setting, token, w, (local) => {
    if (local.shared[String(message.id)]) throw new Error('This card is already with the circle')
    local.shared[String(message.id)] = { card, at: w.at, rule: opts.rule, asked: opts.asked, ...(opts.auto ? { agent: true as const } : {}) }
  })
  await changed(host, setting.group)
  return { card, sent, dropped }
}

// ---------- actions ----------

const personOnly = (ctx: ActionContext) => {
  if (ctx.by.source !== 'person') throw new Error('Only a person shares a card with the circle or answers one: press the button yourself')
}

async function claimHub(host: ExtensionHost, setting: Joined, token: string, keys: Keys, project: string, n: number) {
  const w = signWire<Extract<Wire, { kind: 'hub' }>>({ v: 1, kind: 'hub', group: setting.group, by: setting.me, at: now(), slot: slotOf(setting.group, project), n }, keys)
  if (!(await post(setting, token, w))) throw new Error('The relay is out of reach; try again when it is back')
  stateOf(host).records.set(w.id, w)
  await changed(host, setting.group)
}

async function ready(host: ExtensionHost) {
  const setting = await settingOf(host)
  const { token, keys } = await secretsOf(host, setting?.group)
  if (!setting || !joined(setting) || !token || !keys) throw new Error('Join the circle first: Settings → Circle')
  const { list, cards, joins, hubs } = derive(stateOf(host), setting, keys)
  if (!list) throw new Error(`No verified member list yet from @${setting.creator}`)
  return { setting, token, keys, list, cards, joins, hubs }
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
  const url = String(start.verification_uri)
  if (!deviceUrlOk(url, setting.github)) throw new Error(`GitHub sent a sign-in page that is not on https://github.com/ (${url.slice(0, 80)}): press Sign in with GitHub again`)
  state.device = { code: String(start.user_code), url }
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
  await writeTextAtomically(tokenFile(host, setting.group), got.token, { mode: 0o600 })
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

/** Answers that fit `questions`, or an error that names what is wrong. */
function answersOf(v: unknown, questions: ShareBody['questions']): Answer[] {
  if (v === undefined) return []
  const given = Array.isArray(v) ? v.filter((a): a is Answer => a && typeof a.question === 'string' && (typeof a.answer === 'string' || (Array.isArray(a.answer) && a.answer.every((x: unknown) => typeof x === 'string')))) : []
  if (!Array.isArray(v) || given.length !== v.length) throw new Error('The answers are not in the card\'s format: reload the page and answer again')
  const wrong = answersWrong(questions, given)
  if (wrong) throw new Error(`These answers do not fit the card: ${wrong}. Reload the page and answer again`)
  return given
}
const readersOf = (list: Members, names: string[]): Member[] => list.members.filter((m) => names.includes(m.name))

export const actions = {
  async state(_args: unknown, ctx: ActionContext) {
    return view(ctx.host)
  },
  /** `{ relay, group, clientId }`: starts a new circle that this person creates; sign in next. */
  async create(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { relay, group, clientId } = (args ?? {}) as { [k: string]: unknown }
    if (typeof relay !== 'string' || !relayOk(relay.trim().replace(/\/$/, ''))) throw new Error('The relay URL starts with https://')
    if (typeof group !== 'string' || !GROUP.test(group.trim())) throw new Error('The group name uses lowercase letters, digits and dashes')
    if (typeof clientId !== 'string' || !clientId.trim()) throw new Error('The GitHub OAuth App client id is required')
    if ((await groupsOf(ctx.host))[group.trim()]) throw new Error(`A circle named ${group.trim()} exists on this machine: join it, or pick another name`)
    await writeSetting(ctx.host, group.trim(), (c) => Object.assign(c, { relay: relay.trim().replace(/\/$/, ''), clientId: clientId.trim() }))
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
      delete c.github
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
  /**
   * `{ name }`: the relay deletes his token and invite first, then the creator signs a member list without `name`. Both
   * steps can run again, so a failure anywhere is fixed by pressing Remove again.
   */
  async remove(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { name } = (args ?? {}) as { name?: unknown }
    const { setting, token, keys, list } = await ready(ctx.host)
    if (setting.me !== setting.creator) throw new Error(`Only @${setting.creator} removes members`)
    if (name === setting.creator) throw new Error('The creator cannot remove himself')
    if (typeof name !== 'string' || !list.members.some((m) => m.name === name)) throw new Error(`${String(name)} is not a member`)
    const response = await fetch(`${setting.relay}/g/${setting.group}/revoke`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ login: name }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
    if (!response?.ok) throw new Error(`The relay did not revoke @${name}'s token (${response ? (((await response.json().catch(() => ({}))) as { error?: string }).error ?? response.status) : 'out of reach'}); @${name} is still a member. Press Remove again`)
    const w = signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: setting.group, by: setting.me, at: now(), list: { version: list.version + 1, creator: setting.creator, members: list.members.filter((m) => m.name !== name) } }, keys)
    if (!(await post(setting, token, w))) throw new Error(`The relay revoked @${name}'s token but is out of reach for the new member list: press Remove again when it is back`)
    stateOf(ctx.host).records.set(w.id, w)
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
    const a = (args ?? {}) as { messageId?: unknown; picks?: unknown; note?: unknown; brief?: unknown; rule?: unknown; dueHours?: unknown }
    const brief = limited(a.brief, BRIEF_MAX, 'brief')
    if (!brief) throw new Error('Write or keep a brief: the others need it to judge the card')
    const note = limited(a.note, NOTE_MAX, 'note')
    const rule = (typeof a.rule === 'string' && a.rule in RULES ? a.rule : 'all') as Rule
    const message = await openMessage(host, a.messageId)
    const picks = answersOf(a.picks, message.questions ?? [])
    const due = typeof a.dueHours === 'number' && a.dueHours > 0 ? new Date(Date.now() + Math.min(a.dueHours, DUE_MAX_DAYS * 24) * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z') : undefined
    const at = await ready(host)
    const asked = at.list.members.map((m) => m.name).filter((n) => n !== at.setting.me)
    if (!asked.length) throw new Error('The member list has nobody else yet')
    return shareCard(host, at, message, { picks, ...(note ? { note } : {}), brief, rule, asked, ...(due ? { due } : {}) })
  },
  /** `{ agents, perDay?, dueHours? }`: the standing agents of this project whose cards go to the circle with no press; `agents: []` turns it off. */
  async hub(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const a = (args ?? {}) as { agents?: unknown; perDay?: unknown; dueHours?: unknown }
    if (!Array.isArray(a.agents) || !a.agents.every((n) => typeof n === 'string' && NAME.test(n))) throw new Error('agents is a list of standing agent names, like ["ops"]')
    const agents = [...new Set(a.agents as string[])]
    const perDay = a.perDay === undefined ? HUB_DEFAULT.perDay : Number(a.perDay)
    const dueHours = a.dueHours === undefined ? HUB_DEFAULT.dueHours : Number(a.dueHours)
    if (!Number.isInteger(perDay) || perDay < 1 || perDay > 50) throw new Error('perDay is a whole number from 1 to 50')
    if (!Number.isInteger(dueHours) || dueHours < 1 || dueHours > DUE_MAX_DAYS * 24) throw new Error(`dueHours is a whole number from 1 to ${DUE_MAX_DAYS * 24}`)
    const { setting, token, keys, hubs } = await ready(ctx.host)
    const project = projectName(ctx.host)
    const runs = hubOwner(hubs, slotOf(setting.group, project))
    if (agents.length && runs && runs.owner !== setting.me) throw new Error(`@${runs.owner}'s machine runs the ${project} hub. Press Take over to move it here`)
    if (agents.length && !runs) await claimHub(ctx.host, setting, token, keys, project, 1)
    await writeSetting(ctx.host, setting.group, (c) => {
      const hubs = { ...((c.hubs as Setting['hubs'] | undefined) ?? {}) }
      if (agents.length) hubs[project] = { agents, perDay, dueHours }
      else delete hubs[project]
      c.hubs = hubs as unknown as JsonObject
    })
    return view(ctx.host)
  },
  /** Moves this project's hub to this machine: a new signed hub record every member sees; the old owner's agents stop sending. */
  async takeover(_args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { setting, token, keys, hubs } = await ready(ctx.host)
    const project = projectName(ctx.host)
    const runs = hubOwner(hubs, slotOf(setting.group, project))
    if (!runs) throw new Error('Nobody runs this hub yet: check an agent under Agents may ask the circle')
    if (runs.owner === setting.me) throw new Error('This machine runs the hub already')
    await claimHub(ctx.host, setting, token, keys, project, runs.n + 1)
    return view(ctx.host)
  },
  /** `{ card, how }`: ends a card before its rule is met, `send` with the answers so far or `withdraw` with no decision. */
  async release(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const { card, how } = (args ?? {}) as { card?: unknown; how?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card)) throw new Error('card is required')
    if (how !== 'send' && how !== 'withdraw') throw new Error('how is send or withdraw')
    const { setting, token, keys, cards } = await ready(ctx.host)
    const shown = cards.get(card)
    if (!shown || shown.closed) throw new Error('That card is closed')
    if (shown.release) throw new Error(`@${shown.release.by} released this card already`)
    if (shown.from !== setting.me && !shown.asked.includes(setting.me)) throw new Error('You were not asked on this card')
    if (how === 'send' && shown.from !== setting.me && !shown.answers.some((a) => a.by === setting.me)) throw new Error('Answer or step out first, then send it with the answers so far')
    const w = signWire<Extract<Wire, { kind: 'release' }>>({ v: 1, kind: 'release', group: setting.group, by: setting.me, at: now(), card, how }, keys)
    const sent = await send(ctx.host, setting, token, w)
    await changed(ctx.host, setting.group)
    return { sent }
  },
  /** `{ card, answers, note }`: my signed answer, sealed for every member. */
  async answer(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host
    const { card, answers, note, abstain } = (args ?? {}) as { card?: unknown; answers?: unknown; note?: unknown; abstain?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card)) throw new Error('card is required')
    const extra = limited(note, NOTE_MAX, 'note')
    const { setting, token, keys, list, cards } = await ready(host)
    const shown = cards.get(card)
    if (!shown || shown.closed || shown.release || !shown.asked.includes(setting.me)) throw new Error('That card is closed or not shared with you')
    const given = abstain === true ? [] : answersOf(answers, shown.body.questions)
    if (!given.length && !extra && abstain !== true) throw new Error('Pick an answer or write a note')
    if (shown.answers.some((x) => x.by === setting.me)) throw new Error('You already answered this card')
    const body: AnswerBody = { answers: given, ...(extra ? { note: extra } : {}), ...(abstain === true ? { abstain: true as const } : {}) }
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
