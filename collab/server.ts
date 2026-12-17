import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension, GenerationTask, hook, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@/../../server/extensions.ts'
import type { ActionContext } from '@/../../server/actions.ts'
import { every } from '@/../../lib/timers.shared.ts'
import { imagesOf } from '@/../../lib/entries.shared.ts'
import { Messages, MessagesApi } from '@/../../extensions/messages/api.ts'
import type { Message } from '@/../../extensions/messages/api.ts'
import {
  answerPath,
  CARD_ID,
  closedPath,
  FOUNDERS,
  imagePath,
  noteFor,
  parsePath,
  reminder,
  sharePath,
} from './cards.ts'
import type { Answer, Closed, PartnerAnswer, Reply, Share } from './cards.ts'
import {
  admitted,
  commitAndPush,
  ensureClone,
  fetchMain,
  githubFresh,
  githubGet,
  githubSigningKeys,
  keyOf,
  Offline,
  parseSigners,
  publicRefusal,
  readBase64,
  readCards,
  readText,
  REMOTE_REF,
  tipOf,
} from './channel.ts'
import type { Git, Verified } from './channel.ts'

/**
 * Collab: "Ask <partner> too" on an answer card shares it, signed, through a private git channel; the partner answers
 * it with the same card in his Inbox, and the asker's reply carries both answers to the branch.
 */

const TICK_MS = 2 * 60_000
const FRESH_MS = 20_000
const RECENT_MS = 60 * 60_000
const IMAGE_BYTES = 400 * 1024
const IMAGE_PX = 1600

type Setting = {
  me: string
  partner: string
  repo: string
  signingKey: string
  projects: string[]
  logins: { [name: string]: string }
}

async function settingOf(host: ExtensionHost): Promise<Setting | string> {
  const raw = await readFile(join(host.userHome, '.ultimate/settings.json'), 'utf8').then(
    (t) => (JSON.parse(t) as { collab?: { [k: string]: unknown } }).collab,
    () => undefined,
  )
  const need = 'Add "collab": { "me", "partner", "repo", "signingKey", "projects", "logins" } to ~/.ultimate/settings.json'
  if (!raw) return need
  const { me, partner, repo, signingKey, projects, logins } = raw
  if (typeof me !== 'string' || typeof partner !== 'string' || typeof repo !== 'string' || typeof signingKey !== 'string' || !Array.isArray(projects))
    return need
  return {
    me,
    partner,
    repo,
    signingKey: signingKey.replace(/^~(?=\/|$)/, host.userHome),
    projects: projects.filter((p): p is string => typeof p === 'string'),
    logins: (logins && typeof logins === 'object' ? logins : {}) as Setting['logins'],
  }
}

type Local = {
  shared: { [messageId: string]: { card: string; rev: number; at: string; closedAt?: string } }
  answered: { [card: string]: { rev: number; answers: Answer[]; note?: string; at: string } }
  pending: { card: string; files: { path: string; content: string; base64?: true }[]; message: string }[]
}
type State = {
  cache: Map<string, Verified>
  view?: View
  viewAt?: number
  offline?: string
  refused?: string
  ticking?: Promise<void>
  notes: Map<number, (mine: Answer[]) => string>
}

export type CardView = {
  card: string
  rev: number
  from: string
  project: string
  branch: string
  text: string
  questions: Share['questions']
  picks: Answer[]
  note?: string
  images: string[]
  dropped?: string[]
  at: string
  closed?: Closed['reason']
  mine?: PartnerAnswer
  theirs?: PartnerAnswer
  refused?: string
  reminder?: string
}
export type View = {
  me?: string
  partner?: string
  project: string
  enabled: boolean
  setup: string[]
  offline?: string
  incoming: CardView[]
  outgoing: { [messageId: string]: CardView }
}

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const inPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)
const localRepo = (repo: string) => repo.startsWith('/') || repo.startsWith('file://')

const stateOf = (host: ExtensionHost) => host.resource<State>('collab.state', () => ({ cache: new Map(), notes: new Map() }))
const dir = (host: ExtensionHost) => join(host.userHome, '.ultimate/collab')
const localFile = (host: ExtensionHost) => join(host.home, 'collab.json')

async function readLocal(host: ExtensionHost): Promise<Local> {
  const read = await readFile(localFile(host), 'utf8').then((t) => JSON.parse(t) as Partial<Local>, (): Partial<Local> => ({}))
  return { shared: read.shared ?? {}, answered: read.answered ?? {}, pending: read.pending ?? [] }
}
async function writeLocal(host: ExtensionHost, local: Local) {
  await mkdir(host.home, { recursive: true })
  await writeFile(localFile(host), JSON.stringify(local, null, 2))
}

let names = new Map<string, string>()
/** The project's name as the user's project list knows it (a worktree's folder name otherwise). */
const projectName = (host: ExtensionHost) => names.get(host.home) ?? basename(host.projectRoot)
async function learnName(host: ExtensionHost) {
  const current = (await host.projects()).find((p) => p.current)
  if (current) names = new Map(names).set(host.home, current.name)
}

// ---------- one serial queue per process for the channel clone ----------

let queue: Promise<unknown> = Promise.resolve()
const serial = <T>(op: () => Promise<T>): Promise<T> => {
  const next = queue.then(op, op)
  queue = next.catch(() => undefined)
  return next
}

async function channel(host: ExtensionHost, setting: Setting): Promise<Git> {
  const folder = join(dir(host), (setting.repo.match(/([\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? 'channel').replace(/^\.+/, ''))
  await mkdir(dir(host), { recursive: true })
  return ensureClone(folder, setting.repo)
}

// ---------- reading ----------

async function signers(host: ExtensionHost, git: Git, setting: Setting) {
  const text = (await tipOf(git, REMOTE_REF)) ? await readText(git, REMOTE_REF, FOUNDERS) : undefined
  const all = parseSigners(text ?? '')
  if (localRepo(setting.repo)) return { all, failed: [] as string[], ok: admitted(all, 'local', {}) }
  const keys: { [login: string]: string[] } = {}
  const failed: string[] = []
  for (const s of all) {
    const login = setting.logins[s.principal] ?? s.principal
    keys[login] ??= await githubSigningKeys(login).catch((error: unknown) => {
      failed.push(`Could not read ${login}'s signing keys on GitHub: ${(error as Error).message}`)
      return []
    })
  }
  return { all, failed, ok: admitted(all, keys, Object.fromEntries(all.map((s) => [s.principal, setting.logins[s.principal] ?? s.principal]))) }
}

async function setupProblems(setting: Setting, all: { principal: string; key: string }[], ok: { principal: string }[], failed: string[]) {
  const problems = [...failed]
  for (const name of [setting.me, setting.partner]) {
    if (!all.some((s) => s.principal === name)) problems.push(`${name} has no line in the channel's founders file`)
    else if (!ok.some((s) => s.principal === name) && !failed.length) problems.push(`${name}'s key is not a Signing Key on GitHub account ${setting.logins[name] ?? name}`)
  }
  const pub = await new Promise<string | undefined>((resolve) =>
    execFile('ssh-keygen', ['-y', '-P', '', '-f', setting.signingKey], (error, stdout) => resolve(error ? undefined : keyOf(stdout))),
  )
  const line = all.find((s) => s.principal === setting.me)
  if (!pub) problems.push(`The key ${setting.signingKey} cannot sign without a passphrase prompt`)
  else if (line && line.key !== pub) problems.push('Your private key does not match your line in the founders file')
  return problems
}

/** Everything on the channel, as the cards both people see. */
async function load(host: ExtensionHost, setting: Setting, git: Git, local: Local) {
  const tip = await tipOf(git, REMOTE_REF)
  const { all, ok, failed } = await signers(host, git, setting)
  const setup = await setupProblems(setting, all, ok, failed)
  const files = tip ? await readCards(git, REMOTE_REF, ok, stateOf(host).cache) : []
  const cards = new Map<string, CardView>()
  const shares = files.filter((f) => f.ok && f.record?.type === 'share').map((f) => f.record as Share)
  for (const share of shares.toSorted((a, b) => a.rev - b.rev)) {
    if (share.by !== setting.me && share.by !== setting.partner) continue
    cards.set(share.card, {
      card: share.card,
      rev: share.rev,
      from: share.by,
      project: share.project,
      branch: share.branch,
      text: share.text,
      questions: share.questions,
      picks: share.picks,
      ...(share.note ? { note: share.note } : {}),
      images: share.images,
      ...(share.dropped ? { dropped: share.dropped } : {}),
      at: share.at,
    })
  }
  for (const f of files) {
    const named = parsePath(f.path)!
    const card = cards.get(named.card)
    if (!card || named.kind === 'share' || named.kind === 'image') continue
    if (!f.ok) {
      if (named.kind === 'answer') card.refused = f.why
      continue
    }
    if (f.record?.type === 'closed') card.closed = f.record.reason
    if (f.record?.type === 'answer' && f.record.rev === card.rev) {
      const answer = { answers: f.record.answers, ...(f.record.note ? { note: f.record.note } : {}), at: f.record.at, rev: f.record.rev }
      if (f.record.by === card.from) card.mine = answer
      else if (f.record.by !== card.from && (f.record.by === setting.me || f.record.by === setting.partner)) {
        card.theirs = answer
        delete card.refused
      }
    }
  }
  for (const card of cards.values()) {
    const pend = local.pending.find((p) => p.card === card.card)
    if (card.from !== setting.me && !card.theirs && !card.closed && !pend) {
      const due = reminder(card.at, Date.now())
      if (due) card.reminder = due
    }
  }
  return { cards, setup }
}

function viewFrom(host: ExtensionHost, setting: Setting, cards: Map<string, CardView>, setup: string[], local: Local, offline?: string): View {
  const project = projectName(host)
  const enabled = setting.projects.includes(project)
  const mine = setting.projects[0] === project
  const incoming = [...cards.values()].filter(
    (c) => c.from === setting.partner && !c.closed && !local.answered[c.card] && (c.project === project || (mine && !setting.projects.includes(c.project))),
  )
  const outgoing: View['outgoing'] = {}
  for (const [id, s] of Object.entries(local.shared)) {
    const card = cards.get(s.card)
    outgoing[id] = card ?? { card: s.card, rev: s.rev, from: setting.me, project, branch: '', text: '', questions: [], picks: [], images: [], at: s.at }
  }
  return { me: setting.me, partner: setting.partner, project, enabled, setup, incoming, outgoing, ...(offline ? { offline } : {}) }
}

async function refresh(host: ExtensionHost, fetch: boolean): Promise<View> {
  const setting = await settingOf(host)
  const state = stateOf(host)
  if (typeof setting === 'string') return { project: projectName(host), enabled: false, setup: [setting], incoming: [], outgoing: {} }
  if (!setting.projects.includes(projectName(host))) return { project: projectName(host), enabled: false, setup: [], incoming: [], outgoing: {} }
  return serial(async () => {
    const git = await channel(host, setting)
    state.refused = await publicRefusal(setting.repo, githubGet)
    if (state.refused) {
      state.view = { ...viewFrom(host, setting, new Map(), [state.refused], await readLocal(host)), setup: [state.refused] }
      return state.view
    }
    if (fetch) {
      try {
        await fetchMain(git)
        delete state.offline
      } catch (error) {
        state.offline = (error as Error).message
      }
    }
    const local = await readLocal(host)
    if (!state.offline) await flushPending(host, setting, git, local)
    const { cards, setup } = await load(host, setting, git, local)
    await closeAnswered(host, setting, git, cards, local)
    state.view = viewFrom(host, setting, cards, setup, local, state.offline)
    state.viewAt = Date.now()
    keepNotes(host, setting, local, state.view)
    return state.view
  })
}

// ---------- writing ----------

const signing = (setting: Setting) => ({ key: setting.signingKey, name: setting.me, login: setting.logins[setting.me] ?? setting.me })

async function push(host: ExtensionHost, setting: Setting, git: Git, entry: Local['pending'][number]) {
  const refused = await publicRefusal(setting.repo, githubFresh)
  if (refused) throw new Error(refused)
  return commitAndPush(git, signing(setting), async (tip) => {
    if (tip) {
      const taken = new Set((await git(['ls-tree', '-r', '--name-only', tip, '--', `cards/${entry.card}`])).split('\n'))
      if (entry.files.every((f) => taken.has(f.path))) return undefined
      const clash = entry.files.find((f) => taken.has(f.path))
      if (clash) throw new Error(`${clash.path} is already on the channel`)
    }
    return {
      files: entry.files.map((f) => ({ path: f.path, content: f.base64 ? Buffer.from(f.content, 'base64') : f.content })),
      message: entry.message,
    }
  })
}

/** Pushes `entry`, or keeps it for the next tick when the channel is out of reach. */
async function send(host: ExtensionHost, setting: Setting, git: Git, local: Local, entry: Local['pending'][number]) {
  try {
    await push(host, setting, git, entry)
    return true
  } catch (error) {
    if (!(error instanceof Offline)) throw error
    local.pending.push(entry)
    return false
  }
}

async function flushPending(host: ExtensionHost, setting: Setting, git: Git, local: Local) {
  if (!local.pending.length) return
  const left: Local['pending'] = []
  for (const entry of local.pending) {
    try {
      await push(host, setting, git, entry)
    } catch (error) {
      if (error instanceof Offline) left.push(entry)
      else host.notice(`Collab: dropped a saved write for ${entry.card}: ${(error as Error).message}`)
    }
  }
  local.pending = left
  await writeLocal(host, local)
}

/** Closes on the channel each card of mine whose message no longer waits: answered by me, or withdrawn. */
async function closeAnswered(host: ExtensionHost, setting: Setting, git: Git, cards: Map<string, CardView>, local: Local) {
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
  let changed = false
  for (const [id, s] of Object.entries(local.shared)) {
    const message = log?.messages.find((m) => m.id === Number(id))
    const card = cards.get(s.card)
    if (!card || card.closed) {
      if (card?.closed && !s.closedAt) {
        s.closedAt = now()
        changed = true
      }
      continue
    }
    const open = message && message.state !== 'answered' && message.state !== 'dismissed'
    if (open) continue
    const reason: Closed['reason'] = message?.state === 'answered' ? (card.theirs ? 'answered' : 'alone') : 'withdrawn'
    const closed: Closed = { type: 'closed', card: s.card, by: setting.me, reason, at: now() }
    await send(host, setting, git, local, { card: s.card, files: [{ path: closedPath(s.card), content: JSON.stringify(closed, null, 2) }], message: `collab: ${setting.me} closes ${s.card} (${reason})` })
    s.closedAt = closed.at
    changed = true
  }
  if (changed) await writeLocal(host, local)
}

/** The images of message `m`, re-encoded as WebP of at most 1600 px and 400 KB; too large ones are named in `dropped`. */
async function imagesFor(host: ExtensionHost, message: Message) {
  if (!message.images) return { images: [] as Buffer[], dropped: [] as string[] }
  const entry = (await host.harness().commit((tx) => tx.entry(message.images!.entry), context)) as EntryRecord | undefined
  const images: Buffer[] = []
  const dropped: string[] = []
  for (const [i, image] of imagesOf(entry).entries()) {
    const webp = await toWebp(Buffer.from(image.data, 'base64'))
    if (webp) images.push(webp)
    else dropped.push(`image ${i + 1} (over ${IMAGE_BYTES / 1024} KB even at low quality)`)
  }
  return { images, dropped }
}

async function toWebp(bytes: Buffer): Promise<Buffer | undefined> {
  for (const [px, quality] of [[IMAGE_PX, 80], [IMAGE_PX, 60], [1200, 60], [900, 50]] as const) {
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
  if (ctx.by.source !== 'person') throw new Error('Only a person shares a card or answers one: press the button yourself')
}

async function ready(host: ExtensionHost) {
  const setting = await settingOf(host)
  if (typeof setting === 'string') throw new Error(setting)
  if (inPreview() && !localRepo(setting.repo)) throw new Error('A preview writes only to a local channel, never to GitHub')
  if (!setting.projects.includes(projectName(host))) throw new Error(`Collab is off in ${projectName(host)}; add it to collab.projects`)
  const view = await refresh(host, true)
  if (view.setup.length) throw new Error(view.setup.join('. '))
  return setting
}

const text = (v: unknown, max = 4000) => (typeof v === 'string' && v.length <= max ? v : undefined)
const answersOf = (v: unknown): Answer[] =>
  Array.isArray(v) ? v.filter((a): a is Answer => a && typeof a.question === 'string' && (typeof a.answer === 'string' || Array.isArray(a.answer))) : []

export const actions = {
  async state(_args: unknown, ctx: ActionContext) {
    const state = stateOf(ctx.host)
    if (state.view && Date.now() - (state.viewAt ?? 0) < FRESH_MS) return state.view
    return refresh(ctx.host, true)
  },
  async refresh(_args: unknown, ctx: ActionContext) {
    return refresh(ctx.host, true)
  },
  async image(args: unknown, ctx: ActionContext) {
    const { card, rev, n } = (args ?? {}) as { card?: unknown; rev?: unknown; n?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card) || typeof rev !== 'number' || typeof n !== 'number') throw new Error('card, rev and n are required')
    const setting = await settingOf(ctx.host)
    if (typeof setting === 'string') throw new Error(setting)
    const path = imagePath(card, rev, n)
    const git = await channel(ctx.host, setting)
    const verdict = stateOf(ctx.host).cache.values().find((v) => v.path === path)
    if (!verdict?.ok) throw new Error('That image is not a verified part of a shared card')
    return { data: await readBase64(git, REMOTE_REF, path), mimeType: 'image/webp' }
  },
  /** `{ messageId, picks, note }`: shares open card `messageId` with the partner, with the asker's current picks. */
  async share(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host
    const { messageId, picks, note } = (args ?? {}) as { messageId?: unknown; picks?: unknown; note?: unknown }
    if (typeof messageId !== 'number') throw new Error('messageId is required')
    const setting = await ready(host)
    const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, context)
    const message = log?.messages.find((m) => m.id === messageId)
    if (!message || message.to !== 'user' || message.state !== 'delivered' || !message.reply) throw new Error('That card no longer waits for an answer')
    const local = await readLocal(host)
    const before = local.shared[String(messageId)]
    const card = before?.card ?? `${projectName(host).toLowerCase().replace(/[^a-z0-9.-]/g, '-')}-${messageId}-${Date.now().toString(36)}`
    const rev = before ? before.rev + 1 : 1
    const { images, dropped } = await imagesFor(host, message)
    const conversation = host.conversations().find((c) => c.id === message.from)
    const share: Share = {
      type: 'share',
      card,
      rev,
      by: setting.me,
      to: setting.partner,
      project: projectName(host),
      branch: `#${String(message.from)}${conversation?.title ? ` ${conversation.title}` : ''}`,
      text: message.text,
      questions: message.questions ?? [],
      picks: answersOf(picks),
      ...(text(note)?.trim() ? { note: text(note)!.trim() } : {}),
      images: images.map((_, i) => imagePath(card, rev, i)),
      ...(dropped.length ? { dropped } : {}),
      at: now(),
    }
    const mine: Reply = { type: 'answer', card, rev, by: setting.me, answers: share.picks, ...(share.note ? { note: share.note } : {}), at: share.at }
    const files = [
      { path: sharePath(card, rev), content: JSON.stringify(share, null, 2) },
      ...images.map((b, i) => ({ path: imagePath(card, rev, i), content: b.toString('base64'), base64: true as const })),
      ...(share.picks.length ? [{ path: answerPath(card, rev * 2 - 1), content: JSON.stringify(mine, null, 2) }] : []),
    ]
    return serial(async () => {
      const git = await channel(host, setting)
      const sent = await send(host, setting, git, local, { card, files, message: `collab: ${setting.me} shares ${card} (revision ${rev})` })
      local.shared[String(messageId)] = { card, rev, at: share.at }
      await writeLocal(host, local)
      stateOf(host).view = undefined
      return { card, rev, sent, dropped }
    })
  },
  /** `{ card, answers, note }`: the partner's signed answer to the shared card's current revision. */
  async answer(args: unknown, ctx: ActionContext) {
    personOnly(ctx)
    const host = ctx.host
    const { card, rev, answers, note } = (args ?? {}) as { card?: unknown; rev?: unknown; answers?: unknown; note?: unknown }
    if (typeof card !== 'string' || !CARD_ID.test(card) || typeof rev !== 'number') throw new Error('card and rev are required')
    const given = answersOf(answers)
    const extra = text(note)?.trim()
    if (!given.length && !extra) throw new Error('Pick an answer or write a note')
    const setting = await ready(host)
    const view = stateOf(host).view
    const shown = view?.incoming.find((c) => c.card === card)
    if (!shown) throw new Error('That card is closed or not shared with you')
    if (shown.rev !== rev) throw new Error(`${shown.from} updated the card: answer revision ${shown.rev}`)
    const reply: Reply = { type: 'answer', card, rev, by: setting.me, answers: given, ...(extra ? { note: extra } : {}), at: now() }
    return serial(async () => {
      const git = await channel(host, setting)
      const local = await readLocal(host)
      const sent = await send(host, setting, git, local, { card, files: [{ path: answerPath(card, rev * 2), content: JSON.stringify(reply, null, 2) }], message: `collab: ${setting.me} answers ${card}` })
      local.answered[card] = { rev, answers: given, ...(extra ? { note: extra } : {}), at: reply.at }
      await writeLocal(host, local)
      stateOf(host).view = undefined
      return { sent }
    })
  },
}

// ---------- the asker's reply carries the partner's answer ----------

/** The note each recently shared card's reply will carry, from the view the user last saw. */
function keepNotes(host: ExtensionHost, setting: Setting, local: Local, view: View) {
  const notes = new Map<number, (mine: Answer[]) => string>()
  for (const [id, s] of Object.entries(local.shared)) {
    if (s.closedAt && Date.now() - Date.parse(s.closedAt) > RECENT_MS) continue
    const card = view.outgoing[id]
    notes.set(Number(id), (mine) =>
      noteFor({
        partner: setting.partner,
        messageId: Number(id),
        questions: card?.questions ?? [],
        mine,
        theirs: card?.theirs,
        ...(card?.refused ? { refused: card.refused } : {}),
      }),
    )
  }
  stateOf(host).notes = notes
}

/** The note that joins the user's reply to a shared card in the same placement, so the branch reads both answers. */
function partnerNote(host: ExtensionHost, input: { kind: string; data?: unknown }) {
  if (input.kind !== 'board.message') return undefined
  const data = input.data as { from?: unknown; re?: unknown; response?: { answers?: Answer[] }; dismissed?: unknown } | undefined
  if (data?.from !== 'user' || typeof data.re !== 'number' || data.dismissed) return undefined
  return stateOf(host).notes.get(data.re)?.(data.response?.answers ?? [])
}

export default function collab(host: ExtensionHost) {
  host.need(MessagesApi)
  const state = stateOf(host)
  host.onOpen(async (opened) => {
    await learnName(host)
    const setting = await settingOf(host)
    if (typeof setting === 'string' || (inPreview() && !localRepo(setting.repo)) || !setting.projects.includes(projectName(host))) return
    const tick = () => {
      state.ticking ??= refresh(host, true)
        .then(() => undefined)
        .catch((error: unknown) => host.notice(`Collab: ${(error as Error).message}`))
        .finally(() => {
          state.ticking = undefined
        })
    }
    tick()
    opened.defer(every(TICK_MS, tick, { unref: true }))
  })
  return defineExtension({
    name: 'collab',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        beforeInput: (input) => {
          const note = partnerNote(host, input)
          if (!note) return undefined
          return { entries: [{ kind: 'collab.note', data: { text: note }, model: [{ role: 'user' as const, content: note, timestamp: Date.now() }] }] }
        },
      }),
    ],
  })
}
