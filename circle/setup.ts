/**
 * One-time setup for the circle, run by hand:
 *   node setup.ts key                         makes your keys (once) and prints your key line and fingerprint
 *   node setup.ts token <name>                prints a new relay token for <name> and the hash the relay keeps
 *   node setup.ts members <version> <line>…   the creator only: signs member list <version> and posts it to the relay
 * Keys live in ~/.ultimate/circle/keys.json (mode 0600); the token in ~/.ultimate/circle/.env as CIRCLE_TOKEN.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { fingerprint, newKeys, signWire } from './crypto.ts'
import type { Keys } from './crypto.ts'
import { NAME } from './records.ts'
import type { Member, Wire } from './records.ts'

const home = process.env.CIRCLE_HOME ?? homedir()
const dir = join(home, '.ultimate/circle')
const keysFile = join(dir, 'keys.json')
const [command, ...rest] = process.argv.slice(2)

const setting = async () => {
  const s = (JSON.parse(await readFile(join(home, '.ultimate/settings.json'), 'utf8')) as { circle?: { me: string; group: string; relay: string } }).circle
  if (!s) throw new Error('Add "circle" to ~/.ultimate/settings.json first')
  return s
}
const keyLine = (me: string, k: Keys) => `${me} ${k.sign} ${k.box}`

if (command === 'key') {
  const { me } = await setting()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const keys = await readFile(keysFile, 'utf8').then((t) => JSON.parse(t) as Keys, async () => {
    const made = newKeys()
    await writeFile(keysFile, JSON.stringify(made, null, 2), { mode: 0o600 })
    return made
  })
  console.log(`Your key line (send it to the group's creator):\n  ${keyLine(me, keys)}\nYour fingerprint (read it out to the others once):\n  ${fingerprint(keys)}`)
} else if (command === 'token') {
  const name = rest[0]
  if (!name || !NAME.test(name)) throw new Error('usage: node setup.ts token <name>')
  const token = randomBytes(32).toString('base64url')
  console.log(`Token for ${name} (give it to ${name} only; it goes into his ~/.ultimate/circle/.env as CIRCLE_TOKEN=…):\n  ${token}\nHash for the relay's TOKENS secret:\n  "${name}": "${createHash('sha256').update(token).digest('hex')}"`)
} else if (command === 'members') {
  const version = Number(rest[0])
  const lines = rest.slice(1)
  if (!Number.isInteger(version) || version < 1 || !lines.length) throw new Error('usage: node setup.ts members <version> "<name> <sign> <box>"…')
  const s = await setting()
  const keys = JSON.parse(await readFile(keysFile, 'utf8')) as Keys
  const members: Member[] = lines.map((line) => {
    const [name, sign, box] = line.trim().split(/\s+/)
    if (!name || !NAME.test(name) || !sign || !box) throw new Error(`Not a key line: ${line}`)
    return { name, sign, box }
  })
  if (!members.some((m) => m.name === s.me && m.sign === keys.sign)) members.unshift({ name: s.me, sign: keys.sign, box: keys.box })
  const w = signWire<Extract<Wire, { kind: 'members' }>>({ v: 1, kind: 'members', group: s.group, by: s.me, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), list: { version, creator: s.me, members } }, keys)
  const env = parseEnv(await readFile(join(dir, '.env'), 'utf8'))
  const response = await fetch(`${s.relay.replace(/\/$/, '')}/g/${s.group}/records`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CIRCLE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(w),
  })
  console.log(response.ok ? `Member list ${version} is on the relay:` : `The relay refused it (${response.status}): ${await response.text()}`)
  for (const m of members) console.log(`  ${m.name}  ${fingerprint(m)}`)
} else {
  console.log('usage: node setup.ts key | token <name> | members <version> "<name> <sign> <box>"…')
}
