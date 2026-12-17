import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finalAnswer, pickAnswer } from '../answer.ts'
import type { AnswerEntry } from '../answer.ts'

const assistant = (id: number, ...content: unknown[]): AnswerEntry => ({ id, kind: 'pi.assistant', model: [{ role: 'assistant', content }] })
const user = (id: number, text: string): AnswerEntry => ({ id, kind: 'pi.user', model: [{ role: 'user', content: text }] })
const text = (value: string) => ({ type: 'text', text: value })
const call = (name: string, args: Record<string, unknown> = {}) => ({ type: 'toolCall', id: name, name, arguments: args })

test('plain text is a final answer', () => {
  assert.equal(finalAnswer(assistant(2, { type: 'thinking' }, text('All green'))), 'All green')
  assert.equal(pickAnswer([user(1, 'run tests'), assistant(2, text('All green'))], 1, true), 'All green')
})

test('text plus ask is final and says a question card waits', () => {
  const entry = assistant(2, text('Three ideas.'), call('ask', { text: 'card', questions: [{ text: 'Which ideas?' }] }))
  assert.equal(finalAnswer(entry), "Three ideas.\n\nThere's a question card for you: Which ideas?")
  assert.equal(pickAnswer([entry], 1, true), finalAnswer(entry))
})

test('an ask with no text speaks the ask text', () => {
  assert.equal(finalAnswer(assistant(2, call('ask', { text: 'Land it?' }))), "Land it?\n\nThere's a question card for you.")
})

test('text plus another tool call is not final while the run goes on', () => {
  const entries = [assistant(2, text('Let me look.'), call('bash'))]
  assert.equal(finalAnswer(entries[0]), undefined)
  assert.equal(pickAnswer(entries, 1, false), undefined)
  assert.equal(pickAnswer(entries, 1, true), 'Let me look.', 'once the run ended, the last text counts')
})

test('a later final answer wins over earlier text', () => {
  const entries = [assistant(2, text('Looking.'), call('bash')), assistant(3, text('Done.'))]
  assert.equal(pickAnswer(entries, 1, false), 'Done.')
})

test('a run that ended with no text says Ultimate finished', () => {
  assert.equal(pickAnswer([assistant(2, call('bash'))], 1, true), 'Ultimate finished.')
  assert.equal(pickAnswer([], 1, true), 'Ultimate finished.')
})

test('entries before the mark do not count', () => {
  assert.equal(pickAnswer([assistant(1, text('old'))], 1, false), undefined)
})
