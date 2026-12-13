import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeMessage, startLive } from '../live.ts'
import type { Socket } from '../live.ts'

class Fake implements Socket {
  binaryType = ''
  readyState = 1
  sent: any[] = []
  onopen: Socket['onopen'] = null
  onmessage: Socket['onmessage'] = null
  onclose: Socket['onclose'] = null
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3 }
  say(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }) }
}

test('relay: tool call asks @ultimate, answer is spoken, GoAway resumes with the handle', () => {
  const sockets: Fake[] = []
  const asked: string[] = []
  const phases: string[] = []
  const live = startLive(
    () => { const s = new Fake(); sockets.push(s); return s },
    'tok',
    { model: 'models/gemini-4-live' },
    { play() {}, flush() {}, ask: (r) => asked.push(r), phase: (p) => phases.push(p), fail: assert.fail },
    { set: (() => 0) as never, clear: (() => {}) as never },
  )
  const [first] = sockets
  first.onopen?.()
  assert.deepEqual(first.sent[0], { setup: { model: 'models/gemini-4-live' } })
  first.say({ setupComplete: {} })
  first.say({ toolCall: { functionCalls: [{ id: 'c1', name: 'ask_ultimate', args: { request: 'run the tests' } }] } })
  assert.deepEqual(asked, ['run the tests'])
  assert.equal(first.sent[1].toolResponse.functionResponses[0].id, 'c1')
  live.answered('All green')
  assert.equal(first.sent[2].realtimeInput.text, 'ULTIMATE ANSWERED: All green')
  first.say({ sessionResumptionUpdate: { newHandle: 'h1' } })
  first.say({ goAway: { timeLeft: '50s' } })
  assert.equal(sockets.length, 2)
  sockets[1].onopen?.()
  assert.deepEqual(sockets[1].sent[0].setup.sessionResumption, { handle: 'h1' })
  assert.equal(phases.at(-1), 'sent')
})

test('a quota close names the limit', () => {
  assert.match(closeMessage(1011, 'RESOURCE_EXHAUSTED quota'), /free-tier limit/)
})
