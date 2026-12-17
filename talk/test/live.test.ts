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
    { play() {}, flush() {}, ask: (r) => asked.push(r), status: async () => ({}), context: () => 'Project: p', phase: (p) => phases.push(p), fail: assert.fail },
    { set: (() => 0) as never, clear: (() => {}) as never },
  )
  const [first] = sockets
  first.onopen?.()
  assert.deepEqual(first.sent[0], { setup: { model: 'models/gemini-4-live' } })
  first.say({ setupComplete: {} })
  assert.deepEqual(first.sent[1].clientContent.turns[0].parts[0], { text: 'CONTEXT:\nProject: p' })
  assert.equal(first.sent[1].clientContent.turnComplete, false)
  first.say({ toolCall: { functionCalls: [{ id: 'c1', name: 'ask_ultimate', args: { request: 'run the tests' } }] } })
  assert.deepEqual(asked, ['run the tests'])
  assert.equal(first.sent[2].toolResponse.functionResponses[0].id, 'c1')
  live.answered('All green')
  assert.equal(first.sent[3].realtimeInput.text, 'ULTIMATE ANSWERED: All green')
  first.say({ sessionResumptionUpdate: { newHandle: 'h1' } })
  first.say({ goAway: { timeLeft: '50s' } })
  assert.equal(sockets.length, 2)
  sockets[1].onopen?.()
  assert.deepEqual(sockets[1].sent[0].setup.sessionResumption, { handle: 'h1' })
  assert.equal(phases.at(-1), 'sent')
  sockets[1].say({ setupComplete: {} })
  assert.equal(sockets[1].sent.length, 1, 'a resumed session gets no second context turn')
})

test('get_status is answered from the summary and asks nothing', async () => {
  const socket = new Fake()
  const asked: string[] = []
  startLive(() => socket, 'tok', {}, {
    play() {}, flush() {}, ask: (r) => asked.push(r), status: async () => ({ count: 2 }), context: () => 'Project: p', phase() {}, fail: assert.fail,
  }, { set: (() => 0) as never, clear: (() => {}) as never })
  socket.say({ toolCall: { functionCalls: [{ id: 's1', name: 'get_status' }] } })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(socket.sent[0].toolResponse.functionResponses[0], { id: 's1', name: 'get_status', response: { result: { count: 2 } } })
  assert.deepEqual(asked, [])
})

test('a quota close names the limit', () => {
  assert.match(closeMessage(1011, 'RESOURCE_EXHAUSTED quota'), /free-tier limit/)
})

test('get_context answers with the context and asks nothing', () => {
  const socket = new Fake()
  startLive(() => socket, 'tok', {}, {
    play() {}, flush() {}, ask: assert.fail, status: async () => ({}), context: () => 'Project: flora', phase() {}, fail: assert.fail,
  }, { set: (() => 0) as never, clear: (() => {}) as never })
  socket.say({ toolCall: { functionCalls: [{ id: 'x1', name: 'get_context' }] } })
  assert.deepEqual(socket.sent[0].toolResponse.functionResponses[0], { id: 'x1', name: 'get_context', response: { result: 'Project: flora' } })
})
