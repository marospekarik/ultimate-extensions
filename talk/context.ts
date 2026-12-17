// The context Gemini gets about the shown conversation: project, title, recent turns, open question cards.

type Part = { type: string; text?: string; name?: string; arguments?: Record<string, unknown> }
export type ContextEntry = {
  id: number
  kind: string
  model?: readonly { role?: string; content?: unknown }[]
  data?: unknown
}
export type ContextInput = {
  project?: string
  conversation?: { id: number; title?: string }
  entries: readonly ContextEntry[]
}

export const TURNS = 6
export const TURN_CHARS = 400
/** About 2,000 tokens at 4 characters each. */
export const MAX_CHARS = 8000

const cut = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}
const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? (content as Part[]).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('')
      : ''
const askOf = (entry: ContextEntry) =>
  entry.kind === 'pi.assistant' && Array.isArray(entry.model?.[0]?.content)
    ? (entry.model[0].content as Part[]).find((part) => part.type === 'toolCall' && part.name === 'ask')
    : undefined

const turnOf = (entry: ContextEntry) => {
  const role = entry.kind === 'pi.user' ? 'User' : entry.kind === 'pi.assistant' ? 'Ultimate' : undefined
  if (!role) return undefined
  const ask = askOf(entry)
  const text = textOf(entry.model?.[0]?.content).trim() || (typeof ask?.arguments?.text === 'string' ? ask.arguments.text : '')
  return text.trim() ? `${role}: ${cut(text, TURN_CHARS)}` : undefined
}

/** Question cards still open: an `ask` in Ultimate's last answer, and child questions with no answer yet. */
const openQuestions = (entries: readonly ContextEntry[]) => {
  const open: string[] = []
  const lastAnswer = entries.findLast((entry) => entry.kind === 'pi.assistant')
  const ask = lastAnswer && askOf(lastAnswer)
  const later = lastAnswer && entries.some((entry) => entry.id > lastAnswer.id && entry.kind === 'pi.user')
  if (ask && !later)
    for (const question of (ask.arguments?.questions as { text?: string }[] | undefined) ?? [])
      if (question.text) open.push(cut(question.text, 200))
  const answered = new Set(
    entries.filter((entry) => entry.kind === 'board.answered').map((entry) => (entry.data as { message?: number })?.message),
  )
  for (const entry of entries) {
    const data = entry.data as { message?: number; summary?: string } | undefined
    if (entry.kind === 'board.asked' && !answered.has(data?.message) && data?.summary) open.push(cut(data.summary, 200))
  }
  return open
}

/** Plain text, at most MAX_CHARS: tool calls left out, each turn cut to TURN_CHARS. */
export function buildContext({ project, conversation, entries }: ContextInput) {
  const head = [
    `Project: ${project ?? 'unknown'}`,
    conversation
      ? `Shown conversation: #${conversation.id}${conversation.title ? ` "${cut(conversation.title, 120)}"` : ''}`
      : 'Shown conversation: none',
  ]
  const questions = openQuestions(entries)
  const tail = questions.length ? ['Open question cards:', ...questions.map((q) => `- ${q}`)] : ['Open question cards: none']
  const turns = entries.map(turnOf).filter((turn): turn is string => !!turn).slice(-TURNS)
  const join = () => [...head, 'Recent turns, oldest first:', ...turns, ...tail].join('\n')
  let text = join()
  while (text.length > MAX_CHARS && turns.length) {
    turns.shift()
    text = join()
  }
  return text.slice(0, MAX_CHARS)
}
