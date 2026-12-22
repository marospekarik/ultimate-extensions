/**
 * The circle relay: one Worker and one SQLite Durable Object per group. A member signs in with a GitHub token once; the
 * relay asks GitHub who he is and, when the group's creator invited that login, gives him his own relay token. The log
 * only grows, refuses a second record with the same id, and goes to every connected member at once. Trust in records
 * comes from the signatures each member checks; the relay holds only ciphertext.
 */
import { DurableObject } from 'cloudflare:workers'
import { deviceAuth } from '../crypto.ts'
import { listRefusal, observersOf, ownersOf, parseWire, POLICY_DEFAULT, policyRefusal, REQUESTS_PER_DAY, STATUS_DAYS, writeRefusal } from '../records.ts'
import type { Members, Wire } from '../records.ts'
import { JOIN_PAGE } from './join.ts'

type Env = { GROUP: DurableObjectNamespace<Group>; CREATOR: string; GITHUB_API?: string }
type Login = { login: string; id: number; avatar: string; device?: string }

const MAX_BODY = 1_900_000
const PAGE = 200
const INVITE_DAYS = 7
const STATUS_BYTES = 16_384
const STATUS_EVERY = 55 * 60_000
const STATUS_SLOTS = 40
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === '/join') return new Response(JOIN_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" } })
    const m = /^\/g\/([a-z0-9][a-z0-9-]{0,40})\/(records|ws|session|invites|revoke|hubs|devtoken)$/.exec(new URL(request.url).pathname)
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
    this.sql.exec('CREATE TABLE IF NOT EXISTS links (hash TEXT PRIMARY KEY, login TEXT NOT NULL, expires INTEGER NOT NULL, used_by INTEGER)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, login TEXT NOT NULL, device TEXT NOT NULL, id INTEGER NOT NULL, avatar TEXT NOT NULL, UNIQUE (login, device))')
    this.sql.exec('CREATE TABLE IF NOT EXISTS statuses (login TEXT NOT NULL, slot TEXT NOT NULL, body TEXT, at INTEGER NOT NULL, PRIMARY KEY (login, slot))')
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  creator = () => this.env.CREATOR.toLowerCase()
  latest = () => {
    const body = this.sql.exec<{ body: string }>("SELECT body FROM records WHERE id LIKE 'members-%' ORDER BY seq DESC LIMIT 1").toArray()[0]?.body
    return body ? (JSON.parse(body) as { list: Members }).list : undefined
  }
  /** The policy in force: the newest policy record, which the relay took only after `policyRefusal`. */
  policy = () => {
    const body = this.sql.exec<{ body: string }>("SELECT body FROM records WHERE id LIKE 'policy-%' ORDER BY seq DESC LIMIT 1").toArray()[0]?.body
    const r = body ? (JSON.parse(body) as { version: number; policy: typeof POLICY_DEFAULT }) : undefined
    return r ? { version: r.version, policy: r.policy } : { version: 0, policy: POLICY_DEFAULT }
  }
  owners = () => {
    const list = this.latest()
    return list ? ownersOf(list) : [this.creator()]
  }

  async memberOf(request: Request): Promise<Login | undefined> {
    const token = /^Bearer (\S{16,})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token) return undefined
    const hash = await sha256(token)
    return this.sql.exec<Login>('SELECT login, id, avatar FROM tokens WHERE hash = ?', hash).toArray()[0] ?? this.sql.exec<Login>('SELECT login, id, avatar, device FROM devices WHERE hash = ?', hash).toArray()[0]
  }

  /** A relay token for one device of `who`, certified on the log and not removed: removing that device deletes only it. */
  async deviceToken(who: { login: string; id: number; avatar: string }, device: string) {
    const key = this.latest()?.members.find((m) => m.name === who.login)?.sign
    const live = key && this.authWith({ id: '', kind: 'join' } as unknown as Wire).devices(who.login, key).some((d) => d.device === device && !d.removed)
    if (!live) throw new Error(`device ${device} of @${who.login} is not certified on the log, or was removed`)
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
    this.sql.exec('INSERT OR REPLACE INTO devices (hash, login, device, id, avatar) VALUES (?, ?, ?, ?, ?)', await sha256(token), who.login, device, who.id, who.avatar)
    return token
  }

  /** The device certificates and revocations on the log, then `record`: who may sign what. */
  authWith(record: Wire) {
    const rows = this.sql.exec<{ body: string }>("SELECT body FROM records WHERE id LIKE 'device-%' OR id LIKE 'revoke-%' OR id LIKE 'vault-%' OR id LIKE 'propose-%' ORDER BY seq").toArray()
    const list = this.latest()
    return deviceAuth([...rows.map((r) => JSON.parse(r.body) as Wire), record], (name) => list?.members.find((m) => m.name === name)?.sign)
  }

  after(seq: number) {
    return this.sql.exec<{ seq: number; body: string }>('SELECT seq, body FROM records WHERE seq > ? ORDER BY seq LIMIT ?', seq, PAGE).toArray()
  }

  /** `{ githubToken, invite? }` → `{ token, login, id, avatar, creator }`: a relay token for a member, or for the login an unused invite names. */
  async session(request: Request) {
    const { githubToken, invite, device } = (await request.json().catch(() => ({}))) as { githubToken?: unknown; invite?: unknown; device?: unknown }
    if (typeof githubToken !== 'string') return json({ error: 'githubToken is required' }, 400)
    const response = await fetch(`${this.env.GITHUB_API ?? 'https://api.github.com'}/user`, {
      headers: { authorization: `Bearer ${githubToken}`, accept: 'application/vnd.github+json', 'user-agent': 'circle-relay' },
    })
    if (!response.ok) return json({ error: `GitHub did not accept the sign-in (${response.status}); sign in again` }, 401)
    const user = (await response.json()) as { login: string; id: number; avatar_url: string }
    const login = user.login.toLowerCase()
    const known = this.sql.exec<{ id: number }>('SELECT id FROM tokens WHERE login = ? UNION SELECT id FROM devices WHERE login = ?', login, login).toArray()[0]
    if (known && known.id !== user.id) return json({ error: `@${login} belonged to another GitHub account here; ask an owner to remove the old member first` }, 403)
    const link = typeof invite === 'string' ? this.sql.exec<{ hash: string; login: string; expires: number; used_by: number | null }>('SELECT * FROM links WHERE hash = ?', await sha256(invite)).toArray()[0] : undefined
    const member = !!known || login === this.creator() || !!this.latest()?.members.some((m) => m.name === login)
    if (typeof device === 'string' && /^[0-9a-f]{8}$/.test(device)) {
      if (!member) return json({ error: `@${login} is not a member yet` }, 403)
      return this.deviceToken({ login, id: user.id, avatar: user.avatar_url }, device).then((token) => json({ token, login, id: user.id, avatar: user.avatar_url, creator: login === this.creator() }), (error: Error) => json({ error: error.message }, 403))
    }
    if (!member) {
      if (!link) return json({ error: `@${login} is not invited to this circle; ask an owner for an invite link` }, 403)
      if (link.login !== login) return json({ error: `this invite is for @${link.login}, not @${login}` }, 403)
      if (link.expires < Date.now()) return json({ error: 'this invite expired; ask an owner for a new link' }, 403)
      if (link.used_by !== null && link.used_by !== user.id) return json({ error: 'this invite was used already; ask an owner for a new link' }, 403)
      this.sql.exec('UPDATE links SET used_by = ? WHERE hash = ?', user.id, link.hash)
    }
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
    this.sql.exec('INSERT OR REPLACE INTO tokens (login, hash, id, avatar) VALUES (?, ?, ?, ?)', login, await sha256(token), user.id, user.avatar_url)
    return json({ token, login, id: user.id, avatar: user.avatar_url, creator: login === this.creator() })
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/session') && request.method === 'POST') return this.session(request)
    const member = await this.memberOf(request)
    if (!member) return json({ error: 'sign in with GitHub first: no valid relay token' }, 401)
    if (url.pathname.endsWith('/devtoken') && request.method === 'POST') {
      const { device } = (await request.json().catch(() => ({}))) as { device?: unknown }
      if (typeof device !== 'string' || !/^[0-9a-f]{8}$/.test(device) || member.device) return json({ error: 'a person token trades for one device token' }, 400)
      return this.deviceToken(member, device).then((token) => {
        this.sql.exec('DELETE FROM tokens WHERE login = ?', member.login)
        return json({ token })
      }, (error: Error) => json({ error: error.message }, 403))
    }
    const admin = ['/revoke', '/invites', '/hubs'].find((p) => url.pathname.endsWith(p))
    if (admin) {
      if (!this.owners().includes(member.login)) return json({ error: `only an owner (${this.owners().map((o) => `@${o}`).join(', ')}) does this` }, 403)
      const { login, hash } = (await request.json().catch(() => ({}))) as { login?: unknown; hash?: unknown }
      if (typeof login !== 'string' || !/^[a-z0-9-]{1,39}$/i.test(login)) return json({ error: 'a GitHub login or hub name is required' }, 400)
      const name = login.toLowerCase()
      if (admin === '/revoke') {
        if (this.sql.exec("SELECT 1 FROM records WHERE id LIKE ?", `vault-${member.login}-%`).toArray().length) return json({ error: 'you use device keys: removing a member is a signed member list, which the relay applies itself' }, 403)
        if (this.owners().includes(name)) return json({ error: `@${name} is an owner: make him a member only first` }, 400)
        this.sql.exec('DELETE FROM tokens WHERE login = ?', name)
        this.sql.exec('DELETE FROM devices WHERE login = ?', name)
        this.sql.exec('DELETE FROM links WHERE login = ?', name)
        this.sql.exec('DELETE FROM statuses WHERE login = ?', name)
        for (const ws of this.ctx.getWebSockets(name)) ws.close(4001, 'removed from the circle')
        return json({ revoked: name })
      }
      if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return json({ error: 'hash is the SHA-256 of the secret, in hex' }, 400)
      if (admin === '/hubs') {
        if (!name.startsWith('hub--')) return json({ error: 'a hub name starts with hub--' }, 400)
        if (!this.latest()?.hubs?.some((h) => h.name === name)) return json({ error: `${name} is not on the member list: an owner adds it there first` }, 403)
        this.sql.exec('INSERT OR REPLACE INTO tokens (login, hash, id, avatar) VALUES (?, ?, 0, ?)', name, hash, '')
        return json({ hub: name })
      }
      this.sql.exec('INSERT INTO links (hash, login, expires) VALUES (?, ?, ?)', hash, name, Date.now() + INVITE_DAYS * 86_400_000)
      return json({ invited: name, expires: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString() })
    }
    if (url.pathname.endsWith('/ws')) {
      if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'expected a WebSocket upgrade' }, 426)
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1], [member.login, ...(member.device ? [`${member.login}/${member.device}`] : [])])
      let seq = Number(url.searchParams.get('after') ?? 0) || 0
      if (url.searchParams.has('paged')) this.page(pair[1], seq)
      else {
        for (let page = this.after(seq); page.length; page = this.after(seq)) {
          for (const row of page) pair[1].send(JSON.stringify(row))
          seq = page.at(-1)!.seq
        }
        pair[1].send(JSON.stringify({ caughtUp: seq }))
      }
      return new Response(null, { status: 101, webSocket: pair[0] })
    }
    if (request.method === 'GET') return json({ records: this.after(Number(url.searchParams.get('after') ?? 0) || 0) })
    if (request.method !== 'POST') return json({ error: 'GET or POST' }, 405)
    const body = await request.text()
    if (body.length > MAX_BODY) return json({ error: `a record is at most ${MAX_BODY} bytes` }, 413)
    const record = parseWire(body)
    if (!record) return json({ error: 'the body is not a circle record' }, 400)
    const one = (sql: string, ...args: string[]) => this.sql.exec<{ body: string }>(sql, ...args).toArray()[0]?.body
    const list = this.latest()
    const why = writeRefusal(record, {
      group: /^\/g\/([^/]+)\//.exec(url.pathname)![1]!,
      login: member.login,
      owners: this.owners(),
      members: list?.members.map((m) => m.name) ?? [],
      observers: list ? observersOf(list) : [],
      hubs: list?.hubs?.map((h) => h.name) ?? [],
      hubHeld: (slot, n) => !!one('SELECT body FROM records WHERE id = ?', `hub-${slot}-${n}`),
      requestOf: (req) => {
        const q = one('SELECT body FROM records WHERE id = ?', `request-${req}`)
        return q ? (JSON.parse(q) as { by: string; to: string }) : undefined
      },
      shareOf: (card) => {
        const share = one('SELECT body FROM records WHERE id = ?', `share-${card}-1`)
        return share ? (JSON.parse(share) as { by: string; to: string[]; decider?: string }) : undefined
      },
    })
    const auth = this.authWith(record)
    const key = [...(list?.members ?? []), ...(list?.hubs ?? [])].find((m) => m.name === record.by)?.sign
    const keyOf = (name: string) => list?.members.find((m) => m.name === name)?.sign
    const listWhy = record.kind === 'members' ? listRefusal(list, record, this.creator(), auth.ok) : record.kind === 'policy' ? policyRefusal(this.policy(), this.owners(), record, (w, by) => !!keyOf(by) && auth.ok(w, keyOf(by)!)) : undefined
    const keyWhy = record.kind === 'join' || record.kind === 'members' || (!key && record.kind === 'propose') ? undefined : key ? auth.refusal(record, key) : 'not a member'
    const late = (record.kind === 'request' || record.kind === 'reply') && !(Math.abs(Date.parse(record.at) - Date.now()) <= 10 * 60_000) ? 'the record time is more than 10 minutes off: check the clock of this machine' : undefined
    const day = new Date(Date.now() - 86_400_000).toISOString()
    const flood = record.kind === 'request' && this.sql.exec<{ n: number }>("SELECT count(*) AS n FROM records WHERE id LIKE 'request-%' AND json_extract(body, '$.by') = ? AND json_extract(body, '$.at') > ?", member.login, day).one().n >= REQUESTS_PER_DAY ? `at most ${REQUESTS_PER_DAY} requests a day` : undefined
    if (why || listWhy || keyWhy || late) return json({ error: why ?? listWhy ?? keyWhy ?? late }, 403)
    if (flood) return json({ error: flood }, 429)
    if (record.kind === 'status') return this.status(record, body)
    const held = this.sql.exec<{ body: string }>('SELECT body FROM records WHERE id = ?', record.id).toArray()[0]
    if (held) return json({ error: `${record.id} is already on the relay`, duplicate: true, sig: (JSON.parse(held.body) as { sig?: string }).sig }, 409)
    const { github: _, ...rest } = record
    const stored = record.kind === 'join' ? JSON.stringify({ ...rest, github: { login: member.login, id: member.id, avatar: member.avatar } }) : body
    const seq = this.sql.exec<{ seq: number }>('INSERT INTO records (id, body) VALUES (?, ?) RETURNING seq', record.id, stored).one().seq
    const message = JSON.stringify({ seq, body: stored })
    for (const ws of this.ctx.getWebSockets()) ws.send(message)
    if (record.kind === 'members' && list) {
      const kept = new Set([...record.list.members.map((m) => m.name), ...(record.list.hubs ?? []).map((h) => h.name)])
      for (const gone of [...list.members, ...(list.hubs ?? [])].map((m) => m.name).filter((n) => !kept.has(n))) {
        this.sql.exec('DELETE FROM tokens WHERE login = ?', gone)
        this.sql.exec('DELETE FROM devices WHERE login = ?', gone)
        this.sql.exec('DELETE FROM links WHERE login = ?', gone)
        this.sql.exec('DELETE FROM statuses WHERE login = ?', gone)
        for (const ws of this.ctx.getWebSockets(gone)) ws.close(4001, 'removed from the circle')
      }
    }
    if (record.kind === 'revoke') {
      this.sql.exec('DELETE FROM devices WHERE login = ? AND device = ?', record.by, record.device)
      for (const ws of this.ctx.getWebSockets(`${record.by}/${record.device}`)) ws.close(4002, 'this device was removed')
    }
    return json({ seq })
  }

  /**
   * A member's status for one project: kept apart from the log, one row per member and project, replaced on each write
   * and deleted when he stops sharing. At most one shared status per project every 55 minutes, 40 projects per member,
   * and none older than STATUS_DAYS: the table stays small without pruning the log.
   */
  status(record: Extract<Wire, { kind: 'status' }>, body: string) {
    if (body.length > STATUS_BYTES) return json({ error: `a status is at most ${STATUS_BYTES} bytes` }, 413)
    const now = Date.now()
    this.sql.exec('DELETE FROM statuses WHERE at < ?', now - STATUS_DAYS * 86_400_000)
    const last = this.sql.exec<{ at: number; body: string | null }>('SELECT at, body FROM statuses WHERE login = ? AND slot = ?', record.by, record.slot).toArray()[0]
    if (!record.seal) {
      if (!last?.body) return json({ status: record.id })
      this.sql.exec('UPDATE statuses SET body = NULL WHERE login = ? AND slot = ?', record.by, record.slot)
    } else {
      if (last && now - last.at < STATUS_EVERY) return json({ error: 'one status per project an hour', retry: last.at + STATUS_EVERY }, 429)
      const slots = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM statuses WHERE login = ?', record.by).one().n
      if (!last && slots >= STATUS_SLOTS) return json({ error: `at most ${STATUS_SLOTS} projects share a status per member` }, 429)
      this.sql.exec('INSERT OR REPLACE INTO statuses (login, slot, body, at) VALUES (?, ?, ?, ?)', record.by, record.slot, body, now)
    }
    const message = JSON.stringify({ status: body })
    for (const ws of this.ctx.getWebSockets()) ws.send(message)
    return json({ status: record.id })
  }

  /** One page of the log after `seq`, then `more` (the member asks for the next page), or every shared status and `caughtUp`. */
  page(ws: WebSocket, seq: number) {
    const rows = this.after(seq)
    for (const row of rows) ws.send(JSON.stringify(row))
    if (rows.length === PAGE) return ws.send(JSON.stringify({ more: rows.at(-1)!.seq }))
    for (const { body } of this.sql.exec<{ body: string }>('SELECT body FROM statuses WHERE body IS NOT NULL AND at >= ?', Date.now() - STATUS_DAYS * 86_400_000).toArray()) ws.send(JSON.stringify({ status: body }))
    ws.send(JSON.stringify({ caughtUp: rows.at(-1)?.seq ?? seq }))
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const after = (JSON.parse(String(message)) as { after?: unknown }).after
    if (typeof after === 'number') this.page(ws, after)
  }

  webSocketClose(ws: WebSocket, code: number) {
    ws.close(code === 1005 ? 1000 : code, 'closed')
  }
}
