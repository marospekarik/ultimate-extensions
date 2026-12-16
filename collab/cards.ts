/** What the collab channel stores and the rules about it: pure, browser-safe. */

export type Question = {
  text: string
  kind: 'choice' | 'multi' | 'confirm' | 'text' | 'scale'
  ref?: string
  options?: { label: string; key?: string; detail?: string; recommended?: boolean; preview?: string }[]
  scale?: { min: number; max: number; low?: string; high?: string }
  placeholder?: string
}
export type Answer = { question: string; answer: string | string[] }

/** One revision of a shared card: the asker's question, as his card showed it, and his picks when he shared it. */
export type Share = {
  type: 'share'
  card: string
  rev: number
  by: string
  to: string
  project: string
  branch: string
  text: string
  questions: Question[]
  picks: Answer[]
  note?: string
  images: string[]
  dropped?: string[]
  at: string
}
export type Reply = { type: 'answer'; card: string; rev: number; by: string; answers: Answer[]; note?: string; at: string }
export type Closed = { type: 'closed'; card: string; by: string; reason: 'answered' | 'alone' | 'withdrawn'; at: string }
export type Record = Share | Reply | Closed

export const CARD_ID = /^[a-z0-9][a-z0-9.-]{2,80}$/
export const FOUNDERS = 'founders'
export const REMINDER_MS = 24 * 60 * 60_000

export const sharePath = (card: string, rev: number) => `cards/${card}/share-${rev}.json`
export const imagePath = (card: string, rev: number, n: number) => `cards/${card}/share-${rev}-${n}.webp`
export const answerPath = (card: string, n: number) => `cards/${card}/answer-${n}.json`
export const closedPath = (card: string) => `cards/${card}/closed.json`

/** `cards/<card>/<file>`: the card and which record it is, or undefined for any other path. */
export function parsePath(path: string): { card: string; kind: 'share' | 'image' | 'answer' | 'closed'; n: number } | undefined {
  const m = /^cards\/([^/]+)\/(?:share-(\d+)\.json|share-(\d+)-\d+\.webp|answer-(\d+)\.json|(closed)\.json)$/.exec(path)
  if (!m || !CARD_ID.test(m[1]!)) return undefined
  if (m[2]) return { card: m[1]!, kind: 'share', n: Number(m[2]) }
  if (m[3]) return { card: m[1]!, kind: 'image', n: Number(m[3]) }
  if (m[4]) return { card: m[1]!, kind: 'answer', n: Number(m[4]) }
  return { card: m[1]!, kind: 'closed', n: 0 }
}

const str = (v: unknown): v is string => typeof v === 'string'
const answers = (v: unknown): v is Answer[] =>
  Array.isArray(v) && v.every((a) => a && str(a.question) && (str(a.answer) || (Array.isArray(a.answer) && a.answer.every(str))))

/** The record a channel file holds, or undefined when it is not one. */
export function parseRecord(text: string): Record | undefined {
  let v: { [k: string]: unknown }
  try {
    v = JSON.parse(text) as typeof v
  } catch {
    return undefined
  }
  if (!v || !str(v.card) || !str(v.by) || !str(v.at)) return undefined
  if (v.type === 'share' && typeof v.rev === 'number' && str(v.to) && str(v.project) && str(v.text) && Array.isArray(v.questions) && answers(v.picks) && Array.isArray(v.images))
    return v as unknown as Share
  if (v.type === 'answer' && typeof v.rev === 'number' && answers(v.answers)) return v as unknown as Reply
  if (v.type === 'closed' && ['answered', 'alone', 'withdrawn'].includes(v.reason as string)) return v as unknown as Closed
  return undefined
}

const norm = (a: string | string[]) => [a].flat().map((s) => s.trim().toLowerCase()).toSorted()
const same = (a: string | string[], b: string | string[]) => JSON.stringify(norm(a)) === JSON.stringify(norm(b))

/** The questions on which two answers differ, by their ref (or text): a question only one side answered differs too. */
export function differences(questions: Question[], mine: Answer[], theirs: Answer[]): string[] {
  return questions.flatMap((q) => {
    const a = mine.find((x) => x.question === q.text)
    const b = theirs.find((x) => x.question === q.text)
    if (!a && !b) return []
    return a && b && same(a.answer, b.answer) ? [] : [q.ref ?? q.text]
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
      const head = q?.ref && keys.length === labels.length ? `${q.ref}${keys.join(',')} ` : ''
      return `${head}${labels.join(', ')}`
    })
    .join(' · ')
}

export type PartnerAnswer = { answers: Answer[]; note?: string; at: string; rev: number }

/** The note the asking branch reads with its user's reply, so one input carries both answers. */
export function noteFor(args: {
  partner: string
  messageId: number
  questions: Question[]
  mine: Answer[]
  theirs: PartnerAnswer | undefined
  refused?: string
}): string {
  const { partner, messageId, questions, mine, theirs } = args
  if (!theirs) {
    const why = args.refused ? ` An answer from ${partner} was refused (${args.refused}) and is not counted.` : ''
    return `The user shared message ${messageId} with ${partner}, who did not answer before the user sent.${why} Continue with the user's answer alone.`
  }
  const differ = differences(questions, mine, theirs.answers)
  const verdict = differ.length
    ? `They differ on ${differ.join(', ')}. Both answers stand: before you act on ${differ.length === 1 ? 'it' : 'them'}, ask the user one new card about the difference only, naming both answers.`
    : 'Agree: both gave the same answers.'
  return `${partner} also answered message ${messageId} on the shared card (signed and verified, ${theirs.at}):\n${answerLines(questions, theirs.answers, theirs.note)}\n\n${verdict}`
}

/** The reminder line of a card that waited a day or more, else undefined. */
export function reminder(at: string, now: number): string | undefined {
  const waited = now - Date.parse(at)
  if (!(waited >= REMINDER_MS)) return undefined
  const days = Math.floor(waited / REMINDER_MS)
  return `Waiting ${days === 1 ? '1 day' : `${days} days`}`
}

/** A stable negative message id for an extension card, so the answer card keeps its draft under `message:<id>`. */
export function cardMessageId(card: string): number {
  let h = 0
  for (const c of card) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
  return -(Math.abs(h) % 2_000_000_000) - 1
}

/** Where a remote lives: a local path, a GitHub repository, or something the channel refuses. */
export function remoteKind(url: string): { kind: 'local' } | { kind: 'github'; owner: string; repo: string } | { kind: 'other' } {
  if (url.startsWith('/') || url.startsWith('file://')) return { kind: 'local' }
  const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  return m ? { kind: 'github', owner: m[1]!, repo: m[2]! } : { kind: 'other' }
}
