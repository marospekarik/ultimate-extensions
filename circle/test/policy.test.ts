// T5: the signed team policy, the observer role and the team prompt. Run: node --import ./test/clone.mjs --test test/*.test.ts
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deviceAuth, newKeys, signWire } from '../crypto.ts'
import { cardRefusal, idOf, loosens, parseWire, POLICY_DEFAULT, policyRefusal, writeRefusal } from '../records.ts'
import type { Members, Policy, Wire } from '../records.ts'

const [maros, vavo, ivo] = [newKeys(), newKeys(), newKeys()]
const keyOf: { [n: string]: typeof maros } = { maros, vavo, ivo }
const members: Members = { version: 2, creator: 'maros', owners: ['maros', 'vavo'], observers: ['ivo'], members: Object.entries(keyOf).map(([name, k]) => ({ name, sign: k.sign, box: k.box })) }
const auth = deviceAuth([])
const signed = (w: Wire, by: string) => auth.ok(w, keyOf[by]!.sign)
const loose: Policy = { ...POLICY_DEFAULT, agentCards: true }
const tight: Policy = { ...POLICY_DEFAULT, agentCards: false }
const policy = (by: string, version: number, p: Policy, proposal?: Wire) => signWire<Extract<Wire, { kind: 'policy' }>>({ v: 1, kind: 'policy', group: 'g', by, at: '2026-12-22T00:00:00Z', version, policy: p, ...(proposal ? { proposal } : {}) } as never, keyOf[by]!)
const propose = (by: string, version: number, p: Policy) => signWire<Extract<Wire, { kind: 'propose-policy' }>>({ v: 1, kind: 'propose-policy', group: 'g', by, at: '2026-12-22T00:00:00Z', version, policy: p }, keyOf[by]!)
const owners = ['maros', 'vavo']

test('one owner tightens the policy alone, but loosening it needs a second owner\'s signature on the same policy', () => {
  const v1 = { version: 1, policy: tight }
  assert.equal(policyRefusal({ version: 0, policy: loose }, owners, policy('maros', 1, tight), signed), undefined)
  assert.equal(loosens(tight, loose), true)
  assert.match(policyRefusal(v1, owners, policy('maros', 2, loose), signed)!, /second owner/)
  assert.match(policyRefusal(v1, owners, policy('maros', 2, loose, propose('maros', 2, loose)), signed)!, /second owner/, 'his own proposal is not a second signature')
  assert.match(policyRefusal(v1, owners, policy('maros', 2, loose, propose('vavo', 2, { ...loose, observers: true })), signed)!, /second owner/, 'the co-sign covers another policy')
  assert.match(policyRefusal(v1, owners, policy('maros', 2, loose, propose('ivo', 2, loose)), signed)!, /second owner/, 'an observer cannot co-sign')
  assert.equal(policyRefusal(v1, owners, policy('maros', 2, loose, propose('vavo', 2, loose)), signed), undefined)
  assert.equal(policyRefusal(v1, ['maros'], policy('maros', 2, loose), signed), undefined, 'a team with one owner loosens alone')
  assert.match(policyRefusal(v1, owners, policy('ivo', 2, tight), signed)!, /only an owner/)
  assert.match(policyRefusal(v1, owners, policy('maros', 1, tight), signed)!, /does not follow/, 'an old version cannot be replayed')
  const forged = { ...policy('maros', 2, tight), by: 'vavo' } as Wire as Extract<Wire, { kind: 'policy' }>
  assert.match(policyRefusal(v1, owners, forged, signed)!, /not signed by vavo/)
})

test('a policy with a missing or unknown switch is not a record, so no reader falls back to a looser default', () => {
  const { observers: _, ...short } = POLICY_DEFAULT
  assert.equal(parseWire(JSON.stringify({ ...policy('maros', 1, tight), policy: short })), undefined)
  assert.equal(parseWire(JSON.stringify({ ...policy('maros', 1, tight), policy: { ...tight, money: 'yes' } })), undefined)
  assert.equal(parseWire(JSON.stringify(policy('maros', 1, tight)))?.kind, 'policy')
})

test('the relay takes nothing from an observer but his own device records, and policy records only from an owner', () => {
  const at = (login: string) => ({ group: 'g', login, owners, members: ['maros', 'vavo', 'ivo'], observers: ['ivo'], hubs: [], shareOf: () => ({ by: 'maros', to: ['vavo'] }), hubHeld: () => false, requestOf: () => ({ by: 'maros', to: 'vavo' }) })
  const by = (login: string, kind: string, extra: object = {}) => {
    const w = { v: 1, kind, group: 'g', by: login, at: 'now', sig: '', ...extra } as unknown as Wire
    return { ...w, id: idOf(w) } as Wire
  }
  const writes = [['share', { card: 'c-x', rev: 1, to: ['maros'] }], ['answer', { card: 'c-x', rev: 1 }], ['release', { card: 'c-x', how: 'send' }], ['closed', { card: 'c-x', reason: 'answered' }], ['request', { req: 'r-x', to: 'maros' }], ['reply', { req: 'r-x', n: 1 }], ['status', { slot: '0123456789abcdef' }], ['decision', { ref: 'c-x', n: 2 }], ['policy', { version: 1, policy: tight }], ['propose-policy', { version: 1, policy: tight }], ['members', { list: members }], ['hub', { slot: '0123456789abcdef', n: 1 }]] as const
  for (const [kind, extra] of writes) assert.match(writeRefusal(by('ivo', kind, extra), at('ivo')) ?? '', /only reads/, `${kind} from an observer`)
  assert.equal(writeRefusal(by('ivo', 'revoke', { device: 'aaaaaaaa' }), at('ivo')), undefined, 'he revokes his own device')
  assert.equal(writeRefusal(by('ivo', 'device', { device: 'aaaaaaaa', n: 1 }), at('ivo')), undefined)
  assert.match(writeRefusal(by('vavo', 'request', { req: 'r-y', to: 'ivo' }), at('vavo'))!, /one other member/, 'nobody sends an observer a request')
  assert.match(writeRefusal(by('vavo', 'policy', { version: 1, policy: tight }), { ...at('vavo'), owners: ['maros'] })!, /only an owner/)
  assert.equal(writeRefusal(by('vavo', 'policy', { version: 1, policy: tight }), at('vavo')), undefined)
})

test('every client hides a card the policy forbids: an agent card with agent cards off, a money card that skips an owner, a decider who is no owner', () => {
  const card = { from: 'vavo', asked: ['maros'], auto: false, rule: 'all' as const }
  assert.equal(cardRefusal(POLICY_DEFAULT, members, card), undefined)
  assert.match(cardRefusal(tight, members, { ...card, auto: true })!, /agent cards off/)
  assert.match(cardRefusal(POLICY_DEFAULT, members, { ...card, asked: ['ivo'], tag: 'money' })!, /every owner/)
  assert.match(cardRefusal(POLICY_DEFAULT, members, { ...card, tag: 'contract', rule: 'any' })!, /every owner/)
  assert.match(cardRefusal({ ...POLICY_DEFAULT, ownerDecides: true }, { ...members, owners: ['maros'] }, { ...card, asked: ['maros', 'vavo'], decider: 'vavo' })!, /only an owner decides/)
})

test('an observer is not a member list owner, and a list that makes an owner an observer is not a record', () => {
  const list = (observers: string[]) => signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: 'g', by: 'maros', at: 'now', list: { ...members, version: 1, observers } }, maros)
  assert.equal(parseWire(JSON.stringify(list(['ivo'])))?.kind, 'members')
  assert.equal(parseWire(JSON.stringify(list(['vavo']))), undefined)
  assert.equal(parseWire(JSON.stringify(list(['maros']))), undefined)
})

test('the team prompt goes into the file Pi loads, in its own section, and a second write replaces only that section', async () => {
  const { teamPromptFile, teamTemplate } = await import('../server.ts')
  const dir = await mkdtemp(join(tmpdir(), 'circle-prompt-'))
  try {
    assert.equal((await teamPromptFile(dir, 'x')).file, 'AGENTS.md')
    await writeFile(join(dir, 'CLAUDE.md'), '# Project\n\nOur rules.\n')
    const first = await teamPromptFile(dir, teamTemplate('studio'))
    assert.equal(first.file, 'CLAUDE.md', 'a repo with only CLAUDE.md gets it there, since Pi loads that one')
    assert.match(first.text, /^# Project\n\nOur rules\.\n\n<!-- circle team prompt: start -->\n\n## Team rules \(studio\)/)
    await writeFile(join(dir, 'CLAUDE.md'), `${first.text}\nAfter.\n`)
    const second = await teamPromptFile(dir, 'New rules.')
    assert.equal(second.body, teamTemplate('studio'))
    assert.equal((await teamPromptFile(dir, 'x')).file, 'CLAUDE.md')
    assert.equal(second.text, '# Project\n\nOur rules.\n\n<!-- circle team prompt: start -->\n\nNew rules.\n\n<!-- circle team prompt: end -->\n\nAfter.\n')
    await writeFile(join(dir, 'AGENTS.md'), 'agents')
    assert.equal((await teamPromptFile(dir, 'x')).file, 'AGENTS.md', 'AGENTS.md wins over CLAUDE.md, as in Pi')
    assert.ok((await readFile(join(dir, 'CLAUDE.md'), 'utf8')).includes('After.'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
