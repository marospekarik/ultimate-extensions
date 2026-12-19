/**
 * The circle relay: one Worker and one SQLite Durable Object per group. It keeps a log of signed, sealed records that
 * only grows, refuses a second record with the same id, and sends each new record to every connected member at once.
 * It checks only the bearer token, which keeps strangers out; trust comes from the signatures each member checks.
 */
import { DurableObject } from 'cloudflare:workers'

type Env = { GROUP: DurableObjectNamespace<Group>; TOKENS: string }

const MAX_BODY = 1_900_000
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The member a bearer token belongs to. `TOKENS` maps each member's name to the SHA-256 of his token. */
async function memberOf(request: Request, env: Env) {
  const token = /^Bearer (\S{16,})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return undefined
  const hash = await sha256(token)
  const tokens = JSON.parse(env.TOKENS || '{}') as { [name: string]: string }
  return Object.entries(tokens).find(([, h]) => h === hash)?.[0]
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const m = /^\/g\/([a-z0-9][a-z0-9-]{0,40})\/(records|ws)$/.exec(url.pathname)
    if (!m) return json({ error: 'not found' }, 404)
    const member = await memberOf(request, env)
    if (!member) return json({ error: 'a valid bearer token is required' }, 401)
    const headers = new Headers(request.headers)
    headers.set('x-circle-member', member)
    return env.GROUP.get(env.GROUP.idFromName(m[1]!)).fetch(new Request(request, { headers }))
  },
}

export class Group extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS records (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, body TEXT NOT NULL)')
  }

  after(seq: number) {
    return this.ctx.storage.sql.exec<{ seq: number; body: string }>('SELECT seq, body FROM records WHERE seq > ? ORDER BY seq LIMIT 200', seq).toArray()
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const member = request.headers.get('x-circle-member')!
    const after = Number(url.searchParams.get('after') ?? 0) || 0
    if (url.pathname.endsWith('/ws')) {
      if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'expected a WebSocket upgrade' }, 426)
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1], [member])
      let seq = after
      for (let page = this.after(seq); page.length; page = this.after(seq)) {
        for (const row of page) pair[1].send(JSON.stringify(row))
        seq = page.at(-1)!.seq
      }
      pair[1].send(JSON.stringify({ caughtUp: seq }))
      return new Response(null, { status: 101, webSocket: pair[0] })
    }
    if (request.method === 'GET') return json({ records: this.after(after) })
    if (request.method !== 'POST') return json({ error: 'GET or POST' }, 405)
    const body = await request.text()
    if (body.length > MAX_BODY) return json({ error: `a record is at most ${MAX_BODY} bytes` }, 413)
    let record: { id?: unknown; by?: unknown }
    try {
      record = JSON.parse(body) as typeof record
    } catch {
      return json({ error: 'the body is not JSON' }, 400)
    }
    if (typeof record.id !== 'string' || !/^[a-z0-9.-]{3,160}$/.test(record.id)) return json({ error: 'the record has no valid id' }, 400)
    if (record.by !== member) return json({ error: `a token of ${member} writes only records by ${member}` }, 403)
    const taken = this.ctx.storage.sql.exec('SELECT 1 FROM records WHERE id = ?', record.id).toArray().length
    if (taken) return json({ error: `${record.id} is already on the relay`, duplicate: true }, 409)
    const seq = this.ctx.storage.sql.exec<{ seq: number }>('INSERT INTO records (id, body) VALUES (?, ?) RETURNING seq', record.id, body).one().seq
    const message = JSON.stringify({ seq, body })
    for (const ws of this.ctx.getWebSockets()) ws.send(message)
    return json({ seq })
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === 'ping') ws.send('pong')
  }

  webSocketClose(ws: WebSocket, code: number) {
    ws.close(code === 1005 ? 1000 : code, 'closed')
  }
}
