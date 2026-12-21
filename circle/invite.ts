/** Invite codes: what a co-founder pastes to join. Node only (Buffer). */
import { GROUP, NAME, relayOk } from './records.ts'

/** The invite code a co-founder pastes: where the relay is, which group, who made it and his key's fingerprint. */
export type Invite = { relay: string; group: string; clientId: string; creator: string; creatorFingerprint: string }
export const inviteCode = (v: Invite): string =>
  Buffer.from(JSON.stringify({ relay: v.relay, group: v.group, clientId: v.clientId, creator: v.creator, creatorFingerprint: v.creatorFingerprint } satisfies Invite)).toString('base64url')
export function parseInvite(code: string): Invite {
  let v: { [k: string]: unknown }
  try {
    v = JSON.parse(Buffer.from(code.trim(), 'base64url').toString('utf8')) as typeof v
  } catch {
    throw new Error('That is not a circle invite code: copy the whole code from the person who invited you')
  }
  const { relay, group, clientId, creator, creatorFingerprint } = v ?? {}
  if (![relay, group, clientId, creator, creatorFingerprint].every((x) => typeof x === 'string' && x)) throw new Error('That invite code is incomplete: ask for a new one')
  const invite = { relay: (relay as string).replace(/\/$/, ''), group, clientId, creator, creatorFingerprint } as Invite
  if (!GROUP.test(invite.group)) throw new Error('That invite code names an invalid group: ask for a new one')
  if (!NAME.test(invite.creator)) throw new Error('That invite code names an invalid creator: ask for a new one')
  if (!relayOk(invite.relay)) throw new Error('That invite code names a relay that is not https://: ask for a new one')
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(invite.clientId)) throw new Error('That invite code names an invalid GitHub client id: ask for a new one')
  return invite
}
