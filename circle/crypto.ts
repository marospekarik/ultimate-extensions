/**
 * Keys, signatures and seals, all from `node:crypto`. Each member has an Ed25519 key that signs his records and an
 * X25519 key that opens seals. A seal encrypts its parts once with a random content key (AES-256-GCM) and wraps that
 * key for each reader with X25519, HKDF-SHA256 and AES-256-GCM.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scryptSync, sign, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import type { Assertion, Member, Members, Passkey, Seal, Unsigned, Wire } from './records.ts'
import { canonical, idOf, listRefusal, PASSKEY_KINDS, passkeyBytes, signedBytes } from './records.ts'
import { WORDS } from './words.ts'

/**
 * A person's keys on this machine. `sign` and `box` are his public person keys. Before T2 `signPrivate` (the person
 * key) lives here; the one-time setup replaces it with a recovery key that only his recovery code makes, and `device` signs.
 */
export type Keys = { sign: string; box: string; signPrivate?: string; boxPrivate: string; device?: { id: string; sign: string; signPrivate: string } }
/** The key that signs this machine's records: its device key, or the person key before setup. */
export const signerOf = (keys: Keys) => ({ signPrivate: keys.device?.signPrivate ?? keys.signPrivate! })

const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64')
const raw = (key: KeyObject) => (key.export({ format: 'jwk' }) as { x: string }).x
const fromRaw = (type: 'ed25519' | 'x25519', x: string) => createPublicKey({ key: { kty: 'OKP', crv: type === 'ed25519' ? 'Ed25519' : 'X25519', x }, format: 'jwk' })
const privateOf = (pem: string) => createPrivateKey(pem)

/** A new key pair of each kind; public keys as base64url raw bytes, private ones as PKCS#8 PEM. */
export function newKeys(): Required<Pick<Keys, 'sign' | 'box' | 'signPrivate' | 'boxPrivate'>> {
  const s = generateKeyPairSync('ed25519')
  const x = generateKeyPairSync('x25519')
  return {
    sign: raw(s.publicKey),
    box: raw(x.publicKey),
    signPrivate: s.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    boxPrivate: x.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  }
}

/** What two members compare once, by voice: 6 groups of 4 hex digits over both public keys. */
export function fingerprint(m: Pick<Member, 'sign' | 'box'>): string {
  const hex = createHash('sha256').update(`circle/${m.sign}/${m.box}`).digest('hex').slice(0, 24)
  return hex.match(/.{4}/g)!.join(' ')
}

export function signWire<W extends Wire>(w: Omit<W, 'id' | 'sig'>, keys: { signPrivate: string }): W {
  const withId = { ...w, id: idOf(w as unknown as Unsigned) } as unknown as W
  return { ...withId, sig: sign(null, Buffer.from(signedBytes(withId)), privateOf(keys.signPrivate)).toString('base64') }
}
/** The record with its id, unsigned: what a passkey assertion covers (`challengeOf`) before the device key signs it. */
export const withId = <W extends Wire>(w: Omit<W, 'id' | 'sig'>) => ({ ...w, id: idOf(w as unknown as Unsigned) }) as unknown as Omit<W, 'sig'>
export const challengeOf = (w: object) => createHash('sha256').update(passkeyBytes(w)).digest('base64url')

export function signatureOk(w: Wire, signKey: string): boolean {
  try {
    return verify(null, Buffer.from(signedBytes(w)), fromRaw('ed25519', signKey), Buffer.from(w.sig, 'base64'))
  } catch {
    return false
  }
}

const wrapKey = (shared: Buffer, eph: string, name: string) => Buffer.from(hkdfSync('sha256', shared, Buffer.from(eph), Buffer.from(`circle wrap ${name}`), 32))

function gcm(key: Buffer, data: Buffer, aad: string) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(aad))
  return { iv: b64(iv), ct: b64(Buffer.concat([c.update(data), c.final(), c.getAuthTag()])) }
}
function ungcm(key: Buffer, part: { iv: string; ct: string }, aad: string) {
  const all = Buffer.from(part.ct, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(part.iv, 'base64'))
  d.setAAD(Buffer.from(aad))
  d.setAuthTag(all.subarray(all.length - 16))
  return Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()])
}

/** Seals `parts` for `readers`, bound to `aad` (the group and the record's id), so a seal moved to another record fails. */
export function seal(parts: Buffer[], readers: Member[], aad: string): Seal {
  const content = randomBytes(32)
  const eph = generateKeyPairSync('x25519')
  const ephPub = raw(eph.publicKey)
  const keys: Seal['keys'] = {}
  for (const r of readers) {
    const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: fromRaw('x25519', r.box) })
    const w = gcm(wrapKey(shared, ephPub, r.name), content, aad)
    keys[r.name] = `${w.iv}.${w.ct}`
  }
  return { eph: ephPub, keys, parts: parts.map((p) => gcm(content, p, aad)) }
}

/** The parts of `s`, opened with `me`'s key; throws when it is not sealed for him or was changed. */
export function open(s: Seal, me: string, keys: Keys, aad: string): Buffer[] {
  const wrapped = s.keys[me]
  if (!wrapped) throw new Error(`not sealed for ${me}`)
  const [iv, ct] = wrapped.split('.')
  const shared = diffieHellman({ privateKey: privateOf(keys.boxPrivate), publicKey: fromRaw('x25519', s.eph) })
  const content = ungcm(wrapKey(shared, s.eph, me), { iv: iv!, ct: ct! }, aad)
  return s.parts.map((p) => ungcm(content, p, aad))
}

export const aadOf = (group: string, id: string) => `circle/${group}/${id}`

/** The member list that counts: each version passes `listRefusal`, and version 1 carries the key the user pinned. */
export function memberChain(records: Extract<Wire, { kind: 'members' }>[], creator: string, creatorPin: string, auth = deviceAuth(records)) {
  const refused: { id: string; why: string }[] = []
  let current: Members | undefined
  for (const r of records.toSorted((a, b) => a.list.version - b.list.version)) {
    const first = r.list.members.find((m) => m.name === creator)
    const why =
      listRefusal(current, r, creator, auth.ok) ??
      (!current && first && creatorPin.replace(/\s/g, '') !== fingerprint(first).replace(/\s/g, '') ? `${creator}'s key does not match the fingerprint you pinned` : undefined)
    if (why) refused.push({ id: r.id, why })
    else current = r.list
  }
  return { list: current, refused }
}

export const sameList = (a: Members, b: Members) => canonical(a) === canonical(b)

/** Four words both sides read aloud to check a key: 40 bits of its fingerprint. */
export function words(m: Pick<Member, 'sign' | 'box'> | string): string {
  const n = BigInt(`0x${(typeof m === 'string' ? m : fingerprint(m)).replace(/\s/g, '').slice(0, 10)}`)
  return [3n, 2n, 1n, 0n].map((i) => WORDS[Number((n >> (i * 10n)) & 1023n)]).join(' ')
}

/** The running log hash after the record at `seq` with `body`: each member computes it from what the relay sent him. */
export const chain = (prev: string, seq: number, body: string) => createHash('sha256').update(`${prev}\n${seq}\n${body}`).digest('hex')

// ---------- passkeys, devices, the vault ----------

const unb64url = (s: string) => Buffer.from(s, 'base64url')

/**
 * Why WebAuthn assertion `a` does not prove that the person approved `challenge` with passkey `p`, or undefined when it
 * does: the client data names the challenge and the passkey's host, the authenticator saw the user (UP) and verified
 * him (UV), and the passkey's key signed authenticator data and the client data hash.
 */
export function assertionRefusal(a: Assertion, p: Passkey, challenge: string): string | undefined {
  if (a.id !== p.id) return 'an unknown passkey'
  let cd: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown } | null
  try {
    cd = JSON.parse(unb64url(a.cd).toString('utf8')) as typeof cd
  } catch {
    return 'unreadable client data'
  }
  if (!cd || typeof cd !== 'object' || cd.type !== 'webauthn.get' || cd.challenge !== challenge) return 'the passkey approved something else'
  const origin = typeof cd.origin === 'string' ? URL.parse(cd.origin) : null
  if (!origin || origin.hostname !== p.rp || !(origin.protocol === 'https:' || (origin.protocol === 'http:' && p.rp === 'localhost')) || cd.crossOrigin === true) return `the passkey was used on ${String(cd.origin)}, not ${p.rp}`
  if (![-7, -8, -257].includes(p.alg)) return 'a passkey algorithm circle does not accept'
  const ad = unb64url(a.ad)
  if (ad.length < 37 || !ad.subarray(0, 32).equals(createHash('sha256').update(p.rp).digest())) return 'authenticator data for another host'
  if ((ad[32]! & 0x05) !== 0x05) return 'the authenticator did not verify the user (no PIN or fingerprint)'
  const data = Buffer.concat([ad, createHash('sha256').update(unb64url(a.cd)).digest()])
  try {
    const key = createPublicKey({ key: unb64url(p.key), format: 'der', type: 'spki' })
    return verify(p.alg === -8 ? null : 'sha256', data, key, unb64url(a.sig)) ? undefined : 'a wrong passkey signature'
  } catch {
    return 'a passkey this machine cannot check'
  }
}

type DeviceCert = Extract<Wire, { kind: 'device' }>
/**
 * Who may sign what, from the log in order. A person's first `vault` record, signed by his person key, names his
 * recovery key (`rk`, derived from his recovery code). From then on his records count only when signed by a device
 * key his recovery key certified, and not revoked before them; a
 * person-only record also needs a passkey of that device. A person key copied before the move signs nothing more.
 * A `revoke` counts only when it passes these checks itself, under the person key `keyOf` gives for its writer.
 * `refusal(w, key)` says why `w` does not count with `key` as its writer's person key.
 */
export function deviceAuth(log: Iterable<Wire>, keyOf: (name: string) => string | undefined = () => undefined) {
  const certs: DeviceCert[] = []
  const vaults: Extract<Wire, { kind: 'vault' }>[] = []
  const revokes: Extract<Wire, { kind: 'revoke' }>[] = []
  const revoked = new Map<string, number>()
  const order = new Map<string, number>()
  let i = 0
  for (const w of log) {
    order.set(w.id, i++)
    if (w.kind === 'device') certs.push(w)
    if (w.kind === 'vault') vaults.push(w)
    if (w.kind === 'revoke') revokes.push(w)
  }
  const at = (w: Wire) => order.get(w.id) ?? Infinity
  const vaultOf = (by: string, key: string, before = Infinity) => vaults.find((v) => v.by === by && at(v) < before && !v.dev && signatureOk(v, key))
  const certOf = (by: string, device: string, key: string, before = Infinity): DeviceCert | undefined =>
    certs.filter((c) => c.by === by && c.device === device && at(c) < before && certRefusal(c, key) === undefined).toSorted((a, b) => b.n - a.n)[0]
  const certRefusal = (c: DeviceCert, key: string): string | undefined => {
    const v = vaultOf(c.by, key, at(c))
    if (!v) return `${c.by} has no recovery key on the log before device ${c.device}`
    return !c.dev && signatureOk(c, v.rk) ? undefined : `device ${c.device} is not certified by ${c.by}'s recovery key`
  }
  const passkeyRefusal = (w: Wire, passkeys: Passkey[]) => {
    if (!w.pk) return `${w.by} did not confirm it with his passkey`
    const p = passkeys.find((x) => x.id === w.pk!.id)
    return p ? assertionRefusal(w.pk, p, challengeOf(w)) : 'a passkey this device does not have'
  }
  const refusal = (w: Wire, key: string): string | undefined => {
    if (w.kind === 'vault') return !w.dev && signatureOk(w, key) && vaultOf(w.by, key) === w ? undefined : `${w.by}'s recovery key is set once, by his person key`
    if (w.kind === 'device') return certRefusal(w, key)
    if (!vaultOf(w.by, key, at(w))) {
      if (w.dev || w.kind === 'revoke') return `${w.by} has no device keys yet`
      return signatureOk(w, key) ? undefined : `not signed by ${w.by}'s key`
    }
    if (!w.dev) return `${w.by} uses device keys: a record signed by his old person key does not count`
    const cert = certOf(w.by, w.dev, key, at(w))
    if (!cert) return `device ${w.dev} is not certified by ${w.by}'s recovery key`
    const gone = revoked.get(`${w.by}/${w.dev}`)
    if (gone !== undefined && gone < at(w)) return `device ${w.dev} of ${w.by} was removed`
    if (!signatureOk(w, cert.sign)) return `not signed by ${w.by}'s device ${w.dev}`
    return PASSKEY_KINDS.has(w.kind) ? passkeyRefusal(w, cert.passkeys) : undefined
  }
  /** Each device of `by` under `key`: its latest certificate, and whether it was removed. */
  const devices = (by: string, key: string) =>
    [...new Set(certs.filter((c) => c.by === by).map((c) => c.device))].flatMap((d) => {
      const c = certOf(by, d, key)
      return c ? [{ ...c, removed: revoked.has(`${by}/${d}`) }] : []
    })
  for (const r of revokes) {
    const key = keyOf(r.by)
    if (key && !revoked.has(`${r.by}/${r.device}`) && refusal(r, key) === undefined) revoked.set(`${r.by}/${r.device}`, at(r))
  }
  return { refusal, ok: (w: Wire, key: string) => refusal(w, key) === undefined, devices, certOf: (by: string, device: string, key: string) => certOf(by, device, key), vaultOf: (by: string, key: string) => vaultOf(by, key) }
}
export type DeviceAuth = ReturnType<typeof deviceAuth>

/** A recovery code: 12 words, 120 bits; the person writes it down once and it opens his vault. */
export const recoveryCode = () => {
  const n = BigInt(`0x${randomBytes(15).toString('hex')}`)
  return Array.from({ length: 12 }, (_, i) => WORDS[Number((n >> BigInt(i * 10)) & 1023n)]).join(' ')
}
/**
 * What a recovery code opens: the key that encrypts the vault, and the recovery signing key that certifies devices.
 * Both come from scrypt over the 12 words, salted with the person's public key, so one code serves every circle.
 */
export function fromCode(code: string, person: string) {
  const bytes = scryptSync(code.trim().toLowerCase().split(/\s+/).join(' '), `circle vault/${person}`, 64, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const signer = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), bytes.subarray(32)]), format: 'der', type: 'pkcs8' })
  return { box: bytes.subarray(0, 32), rk: raw(createPublicKey(signer as unknown as Parameters<typeof createPublicKey>[0])), signPrivate: signer.export({ format: 'pem', type: 'pkcs8' }).toString() }
}
/** `data` encrypted under `person`'s recovery code: his vault on the relay, and the copy of his person key on each machine. */
export const lockWithCode = (data: object, code: string, person: string) => gcm(fromCode(code, person).box, Buffer.from(JSON.stringify(data)), 'circle vault')
/** What `lockWithCode` locked, or an error that says the code is wrong. */
export function openWithCode<T>(box: { iv: string; ct: string }, code: string, person: string): T {
  try {
    return JSON.parse(ungcm(fromCode(code, person).box, box, 'circle vault').toString('utf8')) as T
  } catch {
    throw new Error('That recovery code does not open your vault: check each of the 12 words and try again')
  }
}
