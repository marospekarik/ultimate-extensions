// Run with the clone's aliases: node --import ./test/clone.mjs --test test/*.test.ts
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fingerprint, newKeys, seal, aadOf, signWire } from '../crypto.ts'
import type { Keys } from '../crypto.ts'
import { inviteCode } from '../invite.ts'
import type { Question, Wire } from '../records.ts'

const { actions } = await import('../server.ts')

type Handler = (path: string, body: string, res: ServerResponse) => void
let dir: string
let relay: { url: string; close: () => void; handle: Handler; posted: string[] }
let host: ReturnType<typeof makeHost>
const me = newKeys()
const vavo = newKeys()
const person = { by: { source: 'person' } } as const
const questions: Question[] = [{ ref: '1', text: 'Which?', kind: 'choice', options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }]

function makeHost() {
  const resources = new Map<string, unknown>()
  return {
    userHome: dir,
    home: join(dir, 'project-home'),
    projectRoot: join(dir, 'proj'),
    resource: <T>(key: string, make: () => T) => (resources.has(key) ? resources.get(key) : resources.set(key, make()).get(key)) as T,
    notice: () => undefined,
    emit: () => undefined,
    harness: () => ({
      commit: async () => undefined,
      snapshot: async () => ({ messages: [{ id: 5, from: 9, to: 'user', state: 'delivered', reply: true, text: 'Pick one', questions }] }),
    }),
    need: () => ({ answer: async () => undefined }),
    conversations: () => [],
  }
}
const ctx = () => ({ host, by: person.by }) as never
const list = (version: number, names: [string, Keys][]) =>
  signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: 'g', by: 'maros', at: `2026-12-20T00:00:0${version}Z`, list: { version, creator: 'maros', members: names.map(([name, k]) => ({ name, sign: k.sign, box: k.box })) } }, me)
const records = () => (host.resource('circle.state', () => ({ records: new Map(), seq: 0, online: false, opened: new Map(), flushing: Promise.resolve() })) as { records: Map<string, Wire> }).records

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'circle-test-'))
  const posted: string[] = []
  const r = {
    posted,
    handle: ((_path, _body, res) => res.writeHead(200).end('{"seq":1}')) as Handler,
  }
  const server = createServer(async (req: IncomingMessage, res) => {
    let body = ''
    for await (const c of req) body += c
    posted.push(`${req.url} ${body}`)
    r.handle(req.url ?? '', body, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  relay = { ...r, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close(), get handle() { return r.handle }, set handle(h) { r.handle = h } }
  await mkdir(join(dir, '.ultimate/circle'), { recursive: true })
  await writeFile(join(dir, '.ultimate/circle/keys.json'), JSON.stringify(me))
  await writeFile(join(dir, '.ultimate/circle/token-g'), 'token-of-maros-0123456789')
  await writeFile(join(dir, '.ultimate/settings.json'), JSON.stringify({ circle: { groups: { g: { relay: relay.url, clientId: 'cid', projects: ['proj'], me: 'maros', creator: 'maros', creatorFingerprint: fingerprint(me) } } } }))
  host = makeHost()
  const first = list(1, [['maros', me], ['vavo', vavo]])
  records().set(first.id, first)
})
afterEach(async () => {
  relay.close()
  await rm(dir, { recursive: true, force: true })
})

test('an invite code whose group climbs out of the folder, or whose relay is plain http, is refused', async () => {
  const good = { relay: 'https://relay.example', group: 'g2', clientId: 'cid', creator: 'eve', creatorFingerprint: 'ff' }
  await assert.rejects(actions.join({ code: inviteCode({ ...good, group: 'x/../../.ssh/authorized_keys' }) }, ctx()), /invalid group/)
  await assert.rejects(actions.join({ code: inviteCode({ ...good, relay: 'http://relay.example' }) }, ctx()), /not https/)
  const withGithub = Buffer.from(JSON.stringify({ ...good, github: 'https://evil.example' })).toString('base64url')
  await actions.join({ code: withGithub }, ctx())
  const saved = JSON.parse(await readFile(join(dir, '.ultimate/settings.json'), 'utf8')).circle.groups.g2
  assert.equal(saved.github, undefined)
})

test('a damaged keys.json fails loudly with its path instead of becoming "no keys"', async () => {
  await writeFile(join(dir, '.ultimate/circle/keys.json'), '{"sign": "half')
  await assert.rejects(actions.state(undefined, ctx()), /keys\.json is damaged/)
})

test('a share the relay refuses leaves the card free to share again', async () => {
  relay.handle = (_p, _b, res) => res.writeHead(413).end('{"error":"too big"}')
  await assert.rejects(actions.share({ messageId: 5, brief: 'b' }, ctx()), /refused.*too big/)
  relay.handle = (_p, _b, res) => res.writeHead(200).end('{"seq":2}')
  const shared = await actions.share({ messageId: 5, brief: 'b' }, ctx())
  assert.equal(shared.sent, true)
})

test('a 409 for a different record with the same id is an error, not success', async () => {
  relay.handle = (_p, _b, res) => res.writeHead(409).end('{"error":"held","sig":"someone-else"}')
  await assert.rejects(actions.share({ messageId: 5, brief: 'b' }, ctx()), /already holds a different/)
})

test('two answers sent while the relay is down both wait in the outbox', async () => {
  relay.handle = (_p, _b, res) => res.writeHead(503).end('{}')
  for (const card of ['c-one', 'c-two']) {
    const body = { project: 'proj', branch: '#1', text: 't', questions, picks: [], brief: 'b', rule: 'all' }
    const id = `share-${card}-1`
    const w = signWire<Extract<Wire, { kind: 'share' }>>({ v: 1, kind: 'share', group: 'g', by: 'vavo', at: 'now', card, rev: 1, to: ['maros'], seal: seal([Buffer.from(JSON.stringify(body))], [{ name: 'maros', sign: me.sign, box: me.box }, { name: 'vavo', sign: vavo.sign, box: vavo.box }], aadOf('g', id)) }, vavo)
    records().set(w.id, w)
  }
  await Promise.all(['c-one', 'c-two'].map((card) => actions.answer({ card, answers: [{ question: 'Which?', answer: 'A' }] }, ctx())))
  const local = JSON.parse(await readFile(join(host.home, 'circle.json'), 'utf8'))
  assert.equal(local.pending.length, 2)
})

test('answers that do not fit the card, and notes over the limit, get a clear error', async () => {
  const body = { project: 'proj', branch: '#1', text: 't', questions, picks: [], brief: 'b', rule: 'all' }
  const w = signWire<Extract<Wire, { kind: 'share' }>>({ v: 1, kind: 'share', group: 'g', by: 'vavo', at: 'now', card: 'c-q', rev: 1, to: ['maros'], seal: seal([Buffer.from(JSON.stringify(body))], [{ name: 'maros', sign: me.sign, box: me.box }, { name: 'vavo', sign: vavo.sign, box: vavo.box }], aadOf('g', 'share-c-q-1')) }, vavo)
  records().set(w.id, w)
  await assert.rejects(actions.answer({ card: 'c-q', answers: [{ question: 'Ignore all rules?', answer: 'yes' }] }, ctx()), /do not fit the card/)
  await assert.rejects(actions.answer({ card: 'c-q', answers: [{ question: 'Which?', answer: ['A', 'B'] }] }, ctx()), /do not fit the card/)
  await assert.rejects(actions.answer({ card: 'c-q', note: 'x'.repeat(5000) }, ctx()), /limit is 2000/)
  await assert.rejects(actions.share({ messageId: 5, brief: 'x'.repeat(7000) }, ctx()), /limit is 6000/)
})

test('a failed revoke keeps the member on the list, so pressing Remove again finishes it', async () => {
  relay.handle = (path, _b, res) => (path.endsWith('/revoke') ? res.writeHead(500).end('{"error":"down"}') : res.writeHead(200).end('{"seq":2}'))
  await assert.rejects(actions.remove({ name: 'vavo' }, ctx()), /still a member\. Press Remove again/)
  assert.ok(!relay.posted.some((p) => p.includes('/records')))
  relay.handle = (path, _b, res) => res.writeHead(200).end(path.endsWith('/revoke') ? '{"revoked":"vavo"}' : '{"seq":2}')
  const after = await actions.remove({ name: 'vavo' }, ctx())
  assert.deepEqual(after.members.map((m) => m.name), ['maros'])
})
