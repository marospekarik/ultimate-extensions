/**
 * The circle relay: one Worker and one SQLite Durable Object per group. A member signs in with a GitHub token once; the
 * relay asks GitHub who he is and, when the group's creator invited that login, gives him his own relay token. The log
 * only grows, refuses a second record with the same id, and goes to every connected member at once. Trust in records
 * comes from the signatures each member checks; the relay holds only ciphertext.
 */
import { DurableObject } from 'cloudflare:workers'

type Env = { GROUP: DurableObjectNamespace<Group>; CREATOR: string; GITHUB_API?: string }
type Login = { login: string; id: number; avatar: string }

const MAX_BODY = 1_900_000
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const m = /^\/g\/([a-z0-9][a-z0-9-]{0,40})\/(records|ws|session|invites|revoke)$/.exec(new URL(request.url).pathname)
    if (!m) return json({ error: 'not found' }, 404)
    return env.GROUP.get(env.GROUP.idFromName(m[1]!)).fetch(request)
  },
}

export class Group extends DurableObject<Env> {
  sql = this.ctx.storage.sql

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql.exec('CREATE TABLE IF NOT EXISTS records (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, body TEXT NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS tokens (login TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, id INTEGER NOT NULL, avatar TEXT NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS invites (login TEXT PRIMARY KEY)')
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  creator = () => this.env.CREATOR.toLowerCase()

  async memberOf(request: Request): Promise<Login | undefined> {
    const token = /^Bearer (\S{16,})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token) return undefined
    return this.sql.exec<Login>('SELECT login, id, avatar FROM tokens WHERE hash = ?', await sha256(token)).toArray()[0]
  }

  after(seq: number) {
    return this.sql.exec<{ seq: number; body: string }>('SELECT seq, body FROM records WHERE seq > ? ORDER BY seq LIMIT 200', seq).toArray()
  }

  /** `{ githubToken }` → `{ token, login, id, avatar, creator }`: a new relay token for an invited GitHub login. */
  async session(request: Request) {
    const { githubToken } = (await request.json().catch(() => ({}))) as { githubToken?: unknown }
    if (typeof githubToken !== 'string') return json({ error: 'githubToken is required' }, 400)
    const response = await fetch(`${this.env.GITHUB_API ?? 'https://api.github.com'}/user`, {
      headers: { authorization: `Bearer ${githubToken}`, accept: 'application/vnd.github+json', 'user-agent': 'circle-relay' },
    })
    if (!response.ok) return json({ error: `GitHub did not accept the sign-in (${response.status}); sign in again` }, 401)
    const user = (await response.json()) as { login: string; id: number; avatar_url: string }
    const login = user.login.toLowerCase()
    const invited = login === this.creator() || this.sql.exec('SELECT 1 FROM invites WHERE login = ?', login).toArray().length > 0
    if (!invited) return json({ error: `@${login} is not invited to this circle; ask @${this.creator()} to invite you` }, 403)
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
    this.sql.exec('INSERT OR REPLACE INTO tokens (login, hash, id, avatar) VALUES (?, ?, ?, ?)', login, await sha256(token), user.id, user.avatar_url)
    return json({ token, login, id: user.id, avatar: user.avatar_url, creator: login === this.creator() })
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/session') && request.method === 'POST') return this.session(request)
    const member = await this.memberOf(request)
    if (!member) return json({ error: 'sign in with GitHub first: no valid relay token' }, 401)
    if (url.pathname.endsWith('/revoke')) {
      if (member.login !== this.creator()) return json({ error: `only @${this.creator()} removes members` }, 403)
      const { login } = (await request.json().catch(() => ({}))) as { login?: unknown }
      if (typeof login !== 'string' || !/^[a-z0-9-]{1,39}$/i.test(login)) return json({ error: 'a GitHub login is required' }, 400)
      const gone = login.toLowerCase()
      if (gone === this.creator()) return json({ error: 'the creator cannot remove himself' }, 400)
      this.sql.exec('DELETE FROM tokens WHERE login = ?', gone)
      this.sql.exec('DELETE FROM invites WHERE login = ?', gone)
      for (const ws of this.ctx.getWebSockets(gone)) ws.close(4001, 'removed from the circle')
      return json({ revoked: gone })
    }
    if (url.pathname.endsWith('/invites')) {
      if (member.login !== this.creator()) return json({ error: `only @${this.creator()} invites` }, 403)
      const { login } = (await request.json().catch(() => ({}))) as { login?: unknown }
      if (typeof login !== 'string' || !/^[a-z0-9-]{1,39}$/i.test(login)) return json({ error: 'a GitHub login is required' }, 400)
      this.sql.exec('INSERT OR IGNORE INTO invites (login) VALUES (?)', login.toLowerCase())
      return json({ invited: login.toLowerCase() })
    }
    if (url.pathname.endsWith('/ws')) {
      if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'expected a WebSocket upgrade' }, 426)
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1], [member.login])
      let seq = Number(url.searchParams.get('after') ?? 0) || 0
      for (let page = this.after(seq); page.length; page = this.after(seq)) {
        for (const row of page) pair[1].send(JSON.stringify(row))
        seq = page.at(-1)!.seq
      }
      pair[1].send(JSON.stringify({ caughtUp: seq }))
      return new Response(null, { status: 101, webSocket: pair[0] })
    }
    if (request.method === 'GET') return json({ records: this.after(Number(url.searchParams.get('after') ?? 0) || 0) })
    if (request.method !== 'POST') return json({ error: 'GET or POST' }, 405)
    const body = await request.text()
    if (body.length > MAX_BODY) return json({ error: `a record is at most ${MAX_BODY} bytes` }, 413)
    let record: { id?: unknown; by?: unknown; kind?: unknown; github?: unknown }
    try {
      record = JSON.parse(body) as typeof record
    } catch {
      return json({ error: 'the body is not JSON' }, 400)
    }
    if (typeof record.id !== 'string' || !/^[a-z0-9.-]{3,160}$/.test(record.id)) return json({ error: 'the record has no valid id' }, 400)
    if (record.by !== member.login) return json({ error: `a token of ${member.login} writes only records by ${member.login}` }, 403)
    if (this.sql.exec('SELECT 1 FROM records WHERE id = ?', record.id).toArray().length) return json({ error: `${record.id} is already on the relay`, duplicate: true }, 409)
    const { github: _, ...rest } = record
    const stored = record.kind === 'join' ? JSON.stringify({ ...rest, github: { login: member.login, id: member.id, avatar: member.avatar } }) : body
    const seq = this.sql.exec<{ seq: number }>('INSERT INTO records (id, body) VALUES (?, ?) RETURNING seq', record.id, stored).one().seq
    const message = JSON.stringify({ seq, body: stored })
    for (const ws of this.ctx.getWebSockets()) ws.send(message)
    return json({ seq })
  }

  webSocketClose(ws: WebSocket, code: number) {
    ws.close(code === 1005 ? 1000 : code, 'closed')
  }
}
