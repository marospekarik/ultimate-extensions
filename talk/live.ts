import { ASK_TOOL, CONTEXT_TOOL, STATUS_TOOL } from './setup.ts'

export const WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token='
const IDLE_MS = 3 * 60_000

export type Socket = {
  binaryType: string
  readyState: number
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
}

export type Phase = 'connecting' | 'listening' | 'sent' | 'speaking' | 'ended'

export type Hooks = {
  /** Model audio, PCM16 24 kHz. */
  play(pcm: ArrayBuffer): void
  /** The user interrupted: drop queued audio. */
  flush(): void
  /** Gemini heard a request for @ultimate. */
  ask(request: string): void
  /** The cross-project summary, read only. */
  status(): Promise<unknown>
  /** The shown project and conversation as plain text: sent once at start and on get_context. */
  context(): string
  phase(phase: Phase): void
  /** Ends the session with a message for the user. */
  fail(message: string): void
}

const LIMIT = /quota|resource.?exhausted|rate|429/i

export function closeMessage(code: number, reason: string) {
  if (code === 1011 && LIMIT.test(reason))
    return 'Gemini free-tier limit reached (65,000 tokens per minute). Wait a minute and start Talk again.'
  if (code === 1008) return `Gemini closed the session: ${reason || 'idle or invalid token'}`
  return `Gemini closed the session (${code})${reason ? `: ${reason}` : ''}`
}

/**
 * One Live session with resumption. `open` makes a socket for a URL, `setup` is the message the token is locked to.
 * The session ends itself after 3 quiet minutes.
 */
export function startLive(
  open: (url: string) => Socket,
  token: string,
  setup: Record<string, unknown>,
  hooks: Hooks,
  timers: {
    set: (run: () => void, ms: number) => ReturnType<typeof setTimeout>
    clear: (id: ReturnType<typeof setTimeout> | undefined) => void
  } = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (id) => clearTimeout(id),
  },
) {
  let socket: Socket
  let handle: string | undefined
  let done = false
  let waiting = false
  let briefed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const decoder = new TextDecoder()

  const touch = () => {
    timers.clear(timer)
    timer = timers.set(() => end('Talk ended after 3 quiet minutes'), IDLE_MS)
  }
  const send = (message: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(message))
  function end(message?: string) {
    if (done) return
    done = true
    timers.clear(timer)
    socket.close()
    hooks.phase('ended')
    if (message) hooks.fail(message)
  }

  function connect() {
    socket = open(WS + encodeURIComponent(token))
    socket.binaryType = 'arraybuffer'
    socket.onopen = () =>
      send({ setup: handle ? { ...setup, sessionResumption: { handle } } : setup })
    socket.onmessage = (event) => {
      const text = typeof event.data === 'string' ? event.data : decoder.decode(event.data as ArrayBuffer)
      receive(JSON.parse(text))
    }
    socket.onclose = ({ code, reason }) => {
      if (!done && socket === current) end(closeMessage(code, reason))
    }
    const current = socket
  }

  function receive(message: Record<string, any>) {
    if (message.setupComplete) {
      // A resumed session keeps its history, so the context goes once.
      if (!briefed)
        send({ clientContent: { turns: [{ role: 'user', parts: [{ text: `CONTEXT:\n${hooks.context()}` }] }], turnComplete: false } })
      briefed = true
      hooks.phase(waiting ? 'sent' : 'listening')
    }
    if (message.sessionResumptionUpdate?.newHandle) handle = message.sessionResumptionUpdate.newHandle
    if (message.goAway) {
      const old = socket
      old.onclose = null
      connect()
      old.close()
    }
    for (const call of message.toolCall?.functionCalls ?? []) {
      if (call.name === STATUS_TOOL) {
        touch()
        hooks.status().then(
          (result) => send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { result } }] } }),
          (error: Error) => end(`Status failed: ${error.message}`),
        )
        continue
      }
      if (call.name === CONTEXT_TOOL) {
        touch()
        send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { result: hooks.context() } }] } })
        continue
      }
      if (call.name !== ASK_TOOL) continue
      waiting = true
      touch()
      hooks.ask(String(call.args?.request ?? ''))
      hooks.phase('sent')
      send({
        toolResponse: {
          functionResponses: [
            { id: call.id, name: call.name, response: { result: 'sent', scheduling: 'SILENT' } },
          ],
        },
      })
    }
    const content = message.serverContent
    if (!content) return
    if (content.interrupted) hooks.flush()
    if (content.inputTranscription?.text) touch()
    for (const part of content.modelTurn?.parts ?? []) {
      if (!part.inlineData?.data) continue
      touch()
      hooks.phase('speaking')
      hooks.play(Uint8Array.from(atob(part.inlineData.data), (c) => c.charCodeAt(0)).buffer)
    }
    if (content.turnComplete || content.interrupted) hooks.phase(waiting ? 'sent' : 'listening')
  }

  connect()
  touch()
  return {
    audio(pcm: ArrayBuffer) {
      let binary = ''
      for (const byte of new Uint8Array(pcm)) binary += String.fromCharCode(byte)
      send({ realtimeInput: { audio: { data: btoa(binary), mimeType: 'audio/pcm;rate=16000' } } })
    },
    /** @ultimate answered: Gemini speaks the short form. */
    answered(text: string) {
      waiting = false
      touch()
      send({ realtimeInput: { text: `ULTIMATE ANSWERED: ${text}` } })
    },
    end: () => end(),
  }
}
