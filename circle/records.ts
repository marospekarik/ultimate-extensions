/** What the circle's relay carries and the rules about it: pure, browser-safe. */

export type Question = {
  text: string
  kind: 'choice' | 'multi' | 'confirm' | 'text' | 'scale'
  ref?: string
  options?: { label: string; key?: string; detail?: string; recommended?: boolean; preview?: string }[]
  scale?: { min: number; max: number; low?: string; high?: string }
  placeholder?: string
}
export type Answer = { question: string; answer: string | string[] }
export type Rule = 'all' | 'majority' | 'any'
export const RULES: { [r in Rule]: string } = { all: 'Everyone answers', majority: 'A majority answers', any: 'Any one answer' }

export type Member = { name: string; sign: string; box: string; avatar?: string }
/** Who the relay says signed in with GitHub; the relay adds it to a join record, outside the member's signature. */
export type Github = { login: string; id: number; avatar: string }
/** The member list: plain text, signed by the group's creator. Each change raises `version`. */
export type Members = { version: number; creator: string; members: Member[] }

/** What a share carries inside its seal. Part 0 of the seal is this JSON; parts 1… are the images (WebP). */
export type ShareBody = {
  project: string
  branch: string
  text: string
  questions: Question[]
  picks: Answer[]
  note?: string
  brief: string
  rule: Rule
  dropped?: string[]
}
export type AnswerBody = { answers: Answer[]; note?: string }

/** A sealed payload: a content key wrapped for each member, and AES-256-GCM parts under it. */
export type Seal = { eph: string; keys: { [name: string]: string }; parts: { iv: string; ct: string }[] }

/**
 * One record on the relay. `sig` is the writer's Ed25519 signature over the canonical JSON of every other field.
 * `id` is derived from the fields, so the relay's put-if-absent and the reader both refuse a second copy.
 */
export type Wire =
  | { v: 1; kind: 'members'; group: string; id: string; by: string; at: string; list: Members; sig: string }
  | { v: 1; kind: 'share'; group: string; id: string; by: string; at: string; card: string; rev: number; to: string[]; seal: Seal; sig: string }
  | { v: 1; kind: 'answer'; group: string; id: string; by: string; at: string; card: string; rev: number; seal: Seal; sig: string }
  | { v: 1; kind: 'closed'; group: string; id: string; by: string; at: string; card: string; reason: 'answered' | 'withdrawn'; sig: string }
  | { v: 1; kind: 'join'; group: string; id: string; by: string; at: string; sign: string; box: string; github?: Github; sig: string }

export const CARD_ID = /^[a-z0-9][a-z0-9.-]{2,80}$/
export const NAME = /^[a-z0-9][a-z0-9-]{0,38}$/

type Distribute<T> = T extends unknown ? Omit<T, 'id' | 'sig'> : never
export type Unsigned = Distribute<Wire>

export function idOf(w: Unsigned | Wire): string {
  switch (w.kind) {
    case 'members':
      return `members-${w.list.version}`
    case 'share':
      return `share-${w.card}-${w.rev}`
    case 'answer':
      return `answer-${w.card}-${w.rev}-${w.by}`
    case 'closed':
      return `closed-${w.card}`
    case 'join':
      return `join-${w.by}-${w.sign.slice(0, 16).toLowerCase().replace(/[^a-z0-9]/g, '0')}`
  }
}

/** JSON with sorted keys at every level, the bytes a signature covers. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .toSorted()
      .filter((k) => (value as { [k: string]: unknown })[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((value as { [k: string]: unknown })[k])}`)
      .join(',')}}`
  return JSON.stringify(value)
}
export const signedBytes = (w: Wire | Omit<Wire, 'sig'>) => {
  const { sig: _, github: __, ...rest } = w as Wire & { github?: unknown }
  return canonical(rest)
}

const str = (v: unknown): v is string => typeof v === 'string'
const sealOk = (s: unknown): s is Seal => {
  const v = s as Seal
  return !!v && str(v.eph) && !!v.keys && typeof v.keys === 'object' && Array.isArray(v.parts) && v.parts.every((p) => p && str(p.iv) && str(p.ct))
}

/** The record `text` holds, or undefined when it is not a well-formed one. */
export function parseWire(text: string): Wire | undefined {
  let v: { [k: string]: unknown }
  try {
    v = JSON.parse(text) as typeof v
  } catch {
    return undefined
  }
  if (!v || v.v !== 1 || !str(v.group) || !str(v.id) || !str(v.by) || !str(v.at) || !str(v.sig) || !NAME.test(v.by)) return undefined
  if (v.kind === 'members') {
    const list = v.list as Members
    if (!list || typeof list.version !== 'number' || !str(list.creator) || !Array.isArray(list.members)) return undefined
    if (!list.members.every((m) => m && str(m.name) && NAME.test(m.name) && str(m.sign) && str(m.box))) return undefined
    return v as unknown as Wire
  }
  if (v.kind === 'join') return str(v.sign) && str(v.box) ? (v as unknown as Wire) : undefined
  if (!str(v.card) || !CARD_ID.test(v.card)) return undefined
  if (v.kind === 'share' && typeof v.rev === 'number' && Array.isArray(v.to) && v.to.every(str) && sealOk(v.seal)) return v as unknown as Wire
  if (v.kind === 'answer' && typeof v.rev === 'number' && sealOk(v.seal)) return v as unknown as Wire
  if (v.kind === 'closed' && (v.reason === 'answered' || v.reason === 'withdrawn')) return v as unknown as Wire
  return undefined
}

const answersOk = (v: unknown): v is Answer[] =>
  Array.isArray(v) && v.every((a) => a && str(a.question) && (str(a.answer) || (Array.isArray(a.answer) && a.answer.every(str))))

export function parseShareBody(text: string): ShareBody | undefined {
  try {
    const v = JSON.parse(text) as ShareBody
    if (!str(v.project) || !str(v.branch) || !str(v.text) || !str(v.brief) || !Array.isArray(v.questions) || !answersOk(v.picks) || !(v.rule in RULES)) return undefined
    return v
  } catch {
    return undefined
  }
}
export function parseAnswerBody(text: string): AnswerBody | undefined {
  try {
    const v = JSON.parse(text) as AnswerBody
    return answersOk(v.answers) ? v : undefined
  } catch {
    return undefined
  }
}

// ---------- the rules ----------

/** Whether the answers so far meet `rule`, with `asked` the members asked (everyone but the asker). */
export function ruleMet(rule: Rule, asked: string[], answered: string[]): boolean {
  const n = asked.filter((name) => answered.includes(name)).length
  if (!asked.length) return false
  if (rule === 'any') return n >= 1
  if (rule === 'majority') return n > asked.length / 2
  return n === asked.length
}

const norm = (a: string | string[]) => [a].flat().map((s) => s.trim().toLowerCase()).toSorted()
const same = (a: string | string[], b: string | string[]) => JSON.stringify(norm(a)) === JSON.stringify(norm(b))

/** The questions (by ref, else text) on which the given answers do not all agree. */
export function differences(questions: Question[], all: Answer[][]): string[] {
  return questions.flatMap((q) => {
    const given = all.map((answers) => answers.find((a) => a.question === q.text))
    const present = given.filter((a): a is Answer => !!a)
    if (!present.length) return []
    return present.length === given.length && present.every((a) => same(a.answer, present[0]!.answer)) ? [] : [q.ref ?? q.text]
  })
}

/** One line per answer, as the answer card's reply reads: `2b. Question: label`. */
export function answerLines(questions: Question[], given: Answer[], note?: string): string {
  const lines = given.map(({ question, answer }) => {
    const q = questions.find((x) => x.text === question)
    const labels = [answer].flat()
    const keys = (q?.options ?? []).flatMap((o) => (o.key && labels.includes(o.label) ? [o.key] : []))
    const head = q?.ref ? `${q.ref}${keys.length === labels.length ? keys.join(',') : ''}. ` : ''
    return `${head}${question}: ${labels.join(', ')}`
  })
  if (note?.trim()) lines.push(`Note: ${note.trim()}`)
  return lines.join('\n')
}

/** Short picks for a status line: `1b, 2a` when the questions have refs and keys, else the labels. */
export function shortPicks(questions: Question[], given: Answer[]): string {
  return given
    .map(({ question, answer }) => {
      const q = questions.find((x) => x.text === question)
      const labels = [answer].flat()
      const keys = (q?.options ?? []).flatMap((o) => (o.key && labels.includes(o.label) ? [o.key] : []))
      return q?.ref && keys.length === labels.length ? `${q.ref}${keys.join(',')}` : labels.join(', ')
    })
    .join(' · ')
}

export type Given = { by: string; answers: Answer[]; note?: string; at: string }

/** The one input the asking branch reads: every answer, and whether they agree. */
export function circleInput(args: { messageId: number; questions: Question[]; rule: Rule; asked: string[]; given: Given[]; refused: string[]; bySend: boolean }): string {
  const { messageId, questions, rule, asked, given } = args
  const head = args.bySend
    ? `The user sent message ${messageId}'s card before the circle's rule (${RULES[rule].toLowerCase()}) was met.`
    : `The circle answered message ${messageId} (rule: ${RULES[rule].toLowerCase()}).`
  const waiting = asked.filter((name) => !given.some((g) => g.by === name))
  const blocks = given.map((g) => `${g.by} (signed and verified, ${g.at}):\n${answerLines(questions, g.answers, g.note) || '(no picks)'}`)
  const differ = differences(questions, given.filter((g) => g.answers.length).map((g) => g.answers))
  const verdict = given.filter((g) => g.answers.length).length < 2
    ? ''
    : differ.length
      ? `\n\nThey differ on ${differ.join(', ')}. Every answer stands: before you act on ${differ.length === 1 ? 'it' : 'them'}, ask the user one new card about the difference only, naming each answer.`
      : '\n\nAgree: every answer is the same.'
  const tail = [
    waiting.length ? `Not answered yet: ${waiting.join(', ')}.` : '',
    args.refused.length ? `Refused and not counted: ${args.refused.join('; ')}.` : '',
  ].filter(Boolean)
  return `${head}\n\n${blocks.join('\n\n')}${verdict}${tail.length ? `\n\n${tail.join(' ')}` : ''}`
}

/** A stable negative message id for an extension card, so the answer card keeps its draft under `message:<id>`. */
export function cardMessageId(card: string): number {
  let h = 7
  for (const c of `circle:${card}`) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
  return -(Math.abs(h) % 2_000_000_000) - 1
}
