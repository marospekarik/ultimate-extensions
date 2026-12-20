#!/usr/bin/env node
import { createInterface } from 'node:readline'

const sessionId = 'fake-session'
const models = ['gemini-4-neon', 'gemini-4-neon-high']
let model = models[0]
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize')
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  else if (method === 'session/new') send({ id, result: { sessionId } })
  else if (method === 'session/set_model') {
    if (!models.includes(params.modelId))
      send({ id, error: { code: -32602, message: `Unknown model ID: ${params.modelId}` } })
    else {
      model = params.modelId
      send({ id, result: {} })
    }
  } else if (method === 'session/prompt') {
    const text = `${model} answered: ${params.prompt[0].text}`
    send({
      method: 'session/update',
      params: {
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      },
    })
    send({ id, result: { stopReason: 'end_turn' } })
  } else if (id !== undefined)
    send({ id, error: { code: -32601, message: `${method} is not faked` } })
}
