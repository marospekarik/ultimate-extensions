// Picks what Talk tells Gemini when the asked conversation's run ends.

type Part = { type: string; text?: string; name?: string; arguments?: Record<string, unknown> }
export type AnswerEntry = { id: number; kind: string; model?: readonly { role?: string; content?: unknown }[] }

// `ask` is a final answer: it ends the run, so no text follows it.
const ENDS_RUN = new Set(['ask'])

const partsOf = (entry: AnswerEntry) => {
  const message = entry.model?.[0]
  if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  return message.content as Part[]
}
const textOf = (parts: Part[]) =>
  parts.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('').trim()

const askHint = (call: Part) => {
  const questions = call.arguments?.questions as { text?: string }[] | undefined
  const first = questions?.[0]?.text
  return first ? `There's a question card for you: ${first}` : "There's a question card for you."
}

/** The entry's answer when it ends the run: plain text, or text with only run-ending tool calls. */
export const finalAnswer = (entry: AnswerEntry) => {
  const parts = partsOf(entry)
  if (!parts) return undefined
  const calls = parts.filter((part) => part.type === 'toolCall')
  if (calls.some((call) => !ENDS_RUN.has(call.name ?? ''))) return undefined
  const ask = calls.find((call) => call.name === 'ask')
  const text = textOf(parts) || (typeof ask?.arguments?.text === 'string' ? ask.arguments.text.trim() : '')
  if (!ask) return text || undefined
  return [text, askHint(ask)].filter(Boolean).join('\n\n')
}

/**
 * The answer to speak for the entries after `mark`, or undefined while the run goes on.
 * `ended` says the run is over: then the last assistant text counts, or "Ultimate finished.".
 */
export const pickAnswer = (entries: readonly AnswerEntry[], mark: number, ended: boolean) => {
  const after = entries.filter((entry) => entry.id > mark)
  const final = after.map(finalAnswer).filter(Boolean).at(-1)
  if (final) return final
  if (!ended) return undefined
  const texts = after.map((entry) => partsOf(entry)).filter((parts) => parts !== undefined)
  return texts.map(textOf).filter(Boolean).at(-1) ?? 'Ultimate finished.'
}
