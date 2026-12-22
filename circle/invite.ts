/** Invite codes: what a co-founder opens to join, and the hub code a hub machine gives an owner. Node only (Buffer). */
import { GROUP, HUB_PREFIX, NAME, relayOk } from './records.ts'

export type Role = 'member' | 'observer'

/**
 * Where the relay is, which group, its creator and his key's fingerprint. `login` and `secret` make a single-use invite
 * for one GitHub login; the relay keeps only the secret's hash. v0.3 codes have neither.
 */
export type Invite = { relay: string; group: string; clientId: string; creator: string; creatorFingerprint: string; login?: string; secret?: string }
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
const unb64 = (code: string): { [k: string]: unknown } | undefined => {
  try {
    return JSON.parse(Buffer.from(code.trim().replace(/^.*#/, ''), 'base64url').toString('utf8')) as { [k: string]: unknown }
  } catch {
    return undefined
  }
}
/** `role` and `expires` only tell the joiner what he joins: the owner approves from his own record, not from the code. */
export const inviteCode = (v: Invite & { role?: Role; expires?: string }): string => b64({ relay: v.relay, group: v.group, clientId: v.clientId, creator: v.creator, creatorFingerprint: v.creatorFingerprint, login: v.login, secret: v.secret, role: v.role, expires: v.expires })
/** The link an owner sends: the relay's join page, with the code in the fragment so no server logs it. */
export const inviteLink = (v: Invite & { role?: Role; expires?: string }) => `${v.relay}/join#${inviteCode(v)}`
/** A code or a whole invite link. */
export function parseInvite(code: string): Invite {
  const v = unb64(code)
  if (!v) throw new Error('That is not a circle invite: copy the whole link or code from the person who invited you')
  const { relay, group, clientId, creator, creatorFingerprint, login, secret } = v
  if (![relay, group, clientId, creator, creatorFingerprint].every((x) => typeof x === 'string' && x)) throw new Error('That invite code is incomplete: ask for a new one')
  const invite = { relay: (relay as string).replace(/\/$/, ''), group, clientId, creator, creatorFingerprint } as Invite
  if (!GROUP.test(invite.group)) throw new Error('That invite code names an invalid group: ask for a new one')
  if (!NAME.test(invite.creator)) throw new Error('That invite code names an invalid creator: ask for a new one')
  if (!relayOk(invite.relay)) throw new Error('That invite code names a relay that is not https://: ask for a new one')
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(invite.clientId)) throw new Error('That invite code names an invalid GitHub client id: ask for a new one')
  if (typeof login === 'string' && NAME.test(login) && typeof secret === 'string' && /^[0-9a-f]{64}$/.test(secret)) Object.assign(invite, { login, secret })
  return invite
}

/** What a hub machine gives an owner: its key's name and public keys, and the hash of its relay token. */
export type HubCode = { name: string; sign: string; box: string; hash: string }
export const hubCode = (h: HubCode) => b64(h)
export function parseHubCode(code: string): HubCode {
  const v = unb64(code) as Partial<HubCode> | undefined
  if (!v || typeof v.name !== 'string' || !v.name.startsWith(HUB_PREFIX) || !NAME.test(v.name) || typeof v.sign !== 'string' || typeof v.box !== 'string' || typeof v.hash !== 'string' || !/^[0-9a-f]{64}$/.test(v.hash))
    throw new Error('That is not a hub code: copy the whole code from Settings → Circle on the hub machine')
  return { name: v.name, sign: v.sign, box: v.box, hash: v.hash }
}
