/**
 * Keys, signatures and seals, all from `node:crypto`. Each member has an Ed25519 key that signs his records and an
 * X25519 key that opens seals. A seal encrypts its parts once with a random content key (AES-256-GCM) and wraps that
 * key for each reader with X25519, HKDF-SHA256 and AES-256-GCM.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import type { Member, Members, Seal, Unsigned, Wire } from './records.ts'
import { canonical, idOf, ownersChanged, ownersOf, signedBytes } from './records.ts'
import { WORDS } from './words.ts'

export type Keys = { sign: string; box: string; signPrivate: string; boxPrivate: string }

const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64')
const raw = (key: KeyObject) => (key.export({ format: 'jwk' }) as { x: string }).x
const fromRaw = (type: 'ed25519' | 'x25519', x: string) => createPublicKey({ key: { kty: 'OKP', crv: type === 'ed25519' ? 'Ed25519' : 'X25519', x }, format: 'jwk' })
const privateOf = (pem: string) => createPrivateKey(pem)

/** A new key pair of each kind; public keys as base64url raw bytes, private ones as PKCS#8 PEM. */
export function newKeys(): Keys {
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

export function signWire<W extends Wire>(w: Omit<W, 'id' | 'sig'>, keys: Keys): W {
  const withId = { ...w, id: idOf(w as unknown as Unsigned) } as unknown as W
  return { ...withId, sig: sign(null, Buffer.from(signedBytes(withId)), privateOf(keys.signPrivate)).toString('base64') }
}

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

/**
 * The member list that counts. Version 1 is signed by the creator with the key whose fingerprint the user pinned. Each
 * later version is signed by an owner on the list before it. A change to the owners or an owner's key also needs a
 * second owner's `proposal` of the same list, once the list before it has two owners. Anything else is refused.
 */
export function memberChain(records: Extract<Wire, { kind: 'members' }>[], creator: string, creatorPin: string) {
  const refused: { id: string; why: string }[] = []
  let current: Members | undefined
  for (const r of records.toSorted((a, b) => a.list.version - b.list.version)) {
    const owners = current ? ownersOf(current) : [creator]
    const keyOf = (name: string) => (current ?? r.list).members.find((m) => m.name === name)
    const signer = keyOf(r.by)
    const next = ownersOf(r.list)
    const ownersChange = !!current && ownersChanged(current, r.list)
    const p = r.proposal
    const why =
      !owners.includes(r.by) || r.list.creator !== creator
        ? `only an owner (${owners.join(', ')}) changes the members`
        : r.list.version !== (current?.version ?? 0) + 1
          ? `version ${r.list.version} does not follow ${current?.version ?? 0}`
          : !signer || !signatureOk(r, signer.sign)
            ? `not signed by ${r.by}'s key`
            : !current && creatorPin.replace(/\s/g, '') !== fingerprint(signer).replace(/\s/g, '')
              ? `${creator}'s key does not match the fingerprint you pinned`
              : !next.length || next.some((o) => !r.list.members.some((m) => m.name === o))
                ? 'an owner is not on it'
                : (r.list.hubs ?? []).some((h) => r.list.members.some((m) => m.name === h.name))
                  ? 'a hub key has a member\'s name'
                  : ownersChange && owners.length > 1 && !(p && p.by !== r.by && owners.includes(p.by) && p.group === r.group && canonical(p.list) === canonical(r.list) && signatureOk(p, keyOf(p.by)?.sign ?? ''))
                    ? 'a change to the owners needs a second owner\'s signature'
                    : undefined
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
