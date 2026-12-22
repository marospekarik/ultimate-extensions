// T2: device keys, the recovery key and the passkey on person-only records. Run: node --import ./test/clone.mjs --test test/*.test.ts
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { assertionRefusal, challengeOf, deviceAuth, fromCode, newKeys, recoveryCode, signWire, withId } from '../crypto.ts'
import type { Assertion, Passkey, Wire } from '../records.ts'

const b64url = (b: Buffer) => b.toString('base64url')
const RP = 'localhost'
/** A fake authenticator: an ES256 key that signs WebAuthn assertions the way a browser passkey does. */
function authenticator(flags = 0x05) {
  const k = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const passkey: Passkey = { id: b64url(createHash('sha256').update(String(Math.random())).digest()), key: b64url(k.publicKey.export({ format: 'der', type: 'spki' })), alg: -7, rp: RP }
  const assert = (challenge: string, origin = `http://${RP}:4747`): Assertion => {
    const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin }))
    const ad = Buffer.concat([createHash('sha256').update(RP).digest(), Buffer.from([flags]), Buffer.alloc(4)])
    const sig = sign('sha256', Buffer.concat([ad, createHash('sha256').update(cd).digest()]), k.privateKey)
    return { id: passkey.id, ad: b64url(ad), cd: b64url(cd), sig: b64url(sig) }
  }
  return { passkey, assert }
}

const person = newKeys()
const code = recoveryCode()
const recovery = fromCode(code, person.sign)
const at = (n: number) => `2026-12-22T00:00:${String(n).padStart(2, '0')}Z`
const vault = signWire<Extract<Wire, { kind: 'vault' }>>({ v: 1, kind: 'vault', group: 'g', by: 'vavo', at: at(1), box: { iv: 'x', ct: 'y' }, rk: recovery.rk }, person)
const laptop = { ...newKeys(), id: 'aaaaaaaa', auth: authenticator() }
const phone = { ...newKeys(), id: 'bbbbbbbb', auth: authenticator() }
const cert = (d: typeof laptop, n = 1) => signWire<Extract<Wire, { kind: 'device' }>>({ v: 1, kind: 'device', group: 'g', by: 'vavo', at: at(2), device: d.id, n, sign: d.sign, passkeys: [d.auth.passkey], label: d.id }, recovery)
/** A person-only record by `d`, confirmed with its passkey (or not). */
const answer = (d: typeof laptop, card = 'c-card1', withPasskey = true) => {
  const draft = withId<Extract<Wire, { kind: 'answer' }>>({ v: 1, kind: 'answer', group: 'g', by: 'vavo', at: at(5), dev: d.id, card, rev: 1, seal: { eph: 'e', keys: {}, parts: [] } })
  const pk = withPasskey ? { pk: d.auth.assert(challengeOf(draft)) } : {}
  return signWire<Extract<Wire, { kind: 'answer' }>>({ ...draft, ...pk } as never, d)
}

test('a person-only record counts only with a passkey assertion over that record, from a device the recovery key certified', () => {
  const auth = deviceAuth([vault, cert(laptop), answer(laptop), answer(laptop, 'c-card2', false)])
  assert.equal(auth.refusal(answer(laptop), person.sign), undefined)
  assert.match(auth.refusal(answer(laptop, 'c-card2', false), person.sign)!, /did not confirm it with his passkey/)
  const moved = { ...answer(laptop), card: 'c-other' }
  assert.match(deviceAuth([vault, cert(laptop), moved]).refusal(moved, person.sign)!, /not signed by vavo's device/)
})

test('the stolen person key signs nothing once the recovery key exists: the gap Gemini found in keys.json', () => {
  const forged = signWire<Extract<Wire, { kind: 'answer' }>>({ v: 1, kind: 'answer', group: 'g', by: 'vavo', at: at(6), card: 'c-card1', rev: 1, seal: { eph: 'e', keys: {}, parts: [] } }, person)
  assert.equal(deviceAuth([forged]).refusal(forged, person.sign), undefined)
  assert.match(deviceAuth([vault, forged]).refusal(forged, person.sign)!, /old person key does not count/)
  const ownCert = signWire<Extract<Wire, { kind: 'device' }>>({ v: 1, kind: 'device', group: 'g', by: 'vavo', at: at(6), device: 'cccccccc', n: 1, sign: laptop.sign, passkeys: [laptop.auth.passkey], label: 'x' }, person)
  assert.match(deviceAuth([vault, ownCert]).refusal(ownCert, person.sign)!, /not certified by vavo's recovery key/)
  const second = signWire<Extract<Wire, { kind: 'vault' }>>({ v: 1, kind: 'vault', group: 'g', by: 'vavo', at: at(7), box: { iv: 'x', ct: 'y' }, rk: newKeys().sign }, person)
  assert.match(deviceAuth([vault, second]).refusal(second, person.sign)!, /set once/)
})

test('a removed device signs nothing more, and the other device keeps working', () => {
  const draft = withId<Extract<Wire, { kind: 'revoke' }>>({ v: 1, kind: 'revoke', group: 'g', by: 'vavo', at: at(4), dev: phone.id, device: laptop.id })
  const revoke = signWire<Extract<Wire, { kind: 'revoke' }>>({ ...draft, pk: phone.auth.assert(challengeOf(draft)) } as never, phone)
  const late = answer(laptop)
  const auth = deviceAuth([vault, cert(laptop), cert(phone), revoke, late, answer(phone, 'c-card3')], () => person.sign)
  assert.equal(auth.refusal(revoke, person.sign), undefined)
  assert.match(auth.refusal(late, person.sign)!, /was removed/)
  assert.equal(auth.refusal(answer(phone, 'c-card3'), person.sign), undefined)
  assert.deepEqual(auth.devices('vavo', person.sign).filter((d) => !d.removed).map((d) => d.device), [phone.id])
})

test('a passkey assertion fails without user verification, on another host, or for another challenge', () => {
  const draft = withId<Extract<Wire, { kind: 'release' }>>({ v: 1, kind: 'release', group: 'g', by: 'vavo', at: at(5), card: 'c-card1', how: 'send' })
  const c = challengeOf(draft)
  assert.equal(assertionRefusal(laptop.auth.assert(c), laptop.auth.passkey, c), undefined)
  const presenceOnly = authenticator(0x01)
  assert.match(assertionRefusal(presenceOnly.assert(c), presenceOnly.passkey, c)!, /did not verify the user/)
  assert.match(assertionRefusal(laptop.auth.assert(c, 'https://evil.example'), laptop.auth.passkey, c)!, /used on https:\/\/evil\.example/)
  assert.match(assertionRefusal(laptop.auth.assert(challengeOf({ ...draft, how: 'withdraw' })), laptop.auth.passkey, c)!, /approved something else/)
})

test('the recovery code makes the same recovery key on any machine, and a wrong word makes another', () => {
  assert.equal(fromCode(code.toUpperCase().replace(/ /g, '  '), person.sign).rk, recovery.rk)
  const words = code.split(' ')
  assert.notEqual(fromCode([...words.slice(0, 11), words[0] === 'acid' ? 'acorn' : 'acid'].join(' '), person.sign).rk, recovery.rk)
})

test('a revoke with no valid signature or passkey removes nothing: a relay cannot inject one to cut off a device', () => {
  const unsigned = { ...withId<Extract<Wire, { kind: 'revoke' }>>({ v: 1, kind: 'revoke', group: 'g', by: 'vavo', at: at(4), dev: phone.id, device: laptop.id }), sig: 'AAAA' } as Wire
  const noPasskey = signWire<Extract<Wire, { kind: 'revoke' }>>({ v: 1, kind: 'revoke', group: 'g', by: 'vavo', at: at(4), dev: phone.id, device: laptop.id } as never, phone)
  const late = answer(laptop)
  for (const bad of [unsigned, noPasskey]) assert.equal(deviceAuth([vault, cert(laptop), cert(phone), bad, late], () => person.sign).refusal(late, person.sign), undefined)
})
