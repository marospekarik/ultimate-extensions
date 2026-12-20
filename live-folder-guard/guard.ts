import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'

export const refusal =
  'Personal extensions are edited in a worktree: follow ~/.ultimate/skills/preview-personal-extension (git -C ~/.ultimate/extensions worktree add …). The live folder changes only at the merge.'

export function inLiveFolder(path: string, cwd: string, userHome: string) {
  const raw = path.replace(/^@/, '')
  const absolute = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : resolve(cwd, raw)
  const inside = relative(join(userHome, '.ultimate', 'extensions'), absolute)
  return inside === '' || (!inside.startsWith('..') && !inside.startsWith('/'))
}
