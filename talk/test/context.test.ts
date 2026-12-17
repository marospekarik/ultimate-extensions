import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildContext, MAX_CHARS, TURN_CHARS, TURNS } from '../context.ts'
import type { ContextEntry } from '../context.ts'

const user = (id: number, text: string): ContextEntry => ({ id, kind: 'pi.user', model: [{ role: 'user', content: text }] })
const assistant = (id: number, ...content: unknown[]): ContextEntry => ({ id, kind: 'pi.assistant', model: [{ role: 'assistant', content }] })

test('names the project and conversation, and skips tool calls and tool results', () => {
  const text = buildContext({
    project: 'ultimate-marketplace',
    conversation: { id: 55, title: 'Flora landing' },
    entries: [
      user(1, 'Replace the candles on the Flora scene'),
      assistant(2, { type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'Looking.' }, { type: 'toolCall', name: 'bash', arguments: { command: 'rg candles' } }),
      { id: 3, kind: 'pi.toolResult', model: [{ role: 'toolResult', content: [{ type: 'text', text: 'web/flora.ts' }] }] },
    ],
  })
  assert.match(text, /Project: ultimate-marketplace/)
  assert.match(text, /#55 "Flora landing"/)
  assert.match(text, /User: Replace the candles/)
  assert.match(text, /Ultimate: Looking\./)
  assert.doesNotMatch(text, /rg candles|web\/flora|secret/)
})

test('cuts long turns and keeps only the last turns', () => {
  const entries = Array.from({ length: 20 }, (_, i) => user(i + 1, `turn${i + 1} ${'x'.repeat(2000)}`))
  const text = buildContext({ entries })
  const turns = text.split('\n').filter((line) => line.startsWith('User: '))
  assert.equal(turns.length, TURNS)
  assert.match(turns[0], /^User: turn15 /)
  for (const turn of turns) assert.ok(turn.length <= 'User: '.length + TURN_CHARS)
})

test('stays within the size limit', () => {
  const entries = Array.from({ length: 50 }, (_, i) => user(i + 1, 'y'.repeat(5000)))
  const title = 'z'.repeat(5000)
  assert.ok(buildContext({ project: 'p', conversation: { id: 1, title }, entries }).length <= MAX_CHARS)
})

test('lists open question cards, and drops answered ones', () => {
  const ask = { type: 'toolCall', name: 'ask', arguments: { text: 'Three ideas.', questions: [{ text: 'Which ideas?' }] } }
  const entries: ContextEntry[] = [
    { id: 1, kind: 'board.asked', data: { message: 7, summary: 'asks you 1 question · Land it?' } },
    { id: 2, kind: 'board.asked', data: { message: 8, summary: 'asks you 1 question · Old one' } },
    { id: 3, kind: 'board.answered', data: { message: 8 } },
    user(4, 'brainstorm'),
    assistant(5, { type: 'text', text: 'Here they are.' }, ask),
  ]
  const text = buildContext({ entries })
  assert.match(text, /- Which ideas\?/)
  assert.match(text, /- asks you 1 question · Land it\?/)
  assert.doesNotMatch(text, /Old one/)
  assert.doesNotMatch(buildContext({ entries: [...entries, user(6, 'all three')] }), /Which ideas/)
})
