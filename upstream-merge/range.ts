/** Why a range of upstream commits needs @ultimate instead of a merge with no agent. Node built-ins only, so tests run it. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export type Git = (...args: string[]) => Promise<string>

const run = promisify(execFile)

export const gitIn =
  (cwd: string, timeout = 120_000): Git =>
  async (...args) =>
    (await run('git', args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim()

const lines = (text: string) => text.split('\n').filter(Boolean)

/**
 * The reasons `head..remote` goes to @ultimate, empty when a plain `git merge` is safe: a predicted conflict, a new
 * migration guide, a Pi change, a deleted extension, `bin/`, or the web core and extension SDK personal extensions build on.
 */
export async function handover(git: Git, head: string, remote: string): Promise<string[]> {
  const reasons: string[] = []
  const conflicts = await git('merge-tree', '--write-tree', '--name-only', '--no-messages', head, remote).then(
    () => [],
    (error: { code?: number; stdout?: string }) => {
      if (error.code !== 1) throw error
      return lines(error.stdout ?? '').slice(1)
    },
  )
  if (conflicts.length) reasons.push(`a conflict in ${conflicts.length} ${conflicts.length === 1 ? 'file' : 'files'}: ${conflicts.slice(0, 5).join(', ')}`)
  const base = await git('merge-base', head, remote)
  const changed = lines(await git('diff', '--no-renames', '--name-status', base, remote)).map((line) => {
    const [status, path] = line.split('\t') as [string, string]
    return { status, path }
  })
  const paths = changed.map((change) => change.path)
  const migrations = changed.filter((change) => change.status === 'A' && /^migrations\/.+\.md$/.test(change.path) && change.path !== 'migrations/README.md')
  if (migrations.length) reasons.push(`a migration guide: ${migrations.map((change) => change.path).join(', ')}`)
  const piPins = paths.includes('package.json') && /^[+-].*@earendil-works\//m.test(await git('diff', base, remote, '--', 'package.json'))
  if (piPins || paths.some((path) => path.startsWith('patches/'))) reasons.push('a Pi change (@earendil-works pins or patches/)')
  const folders = async (commit: string) => new Set(lines(await git('ls-tree', '-d', '--name-only', commit, 'extensions/')))
  const [before, after] = await Promise.all([folders(base), folders(remote)])
  const deleted = [...before].filter((folder) => !after.has(folder))
  if (deleted.length) reasons.push(`a deleted extension: ${deleted.join(', ')}`)
  if (paths.some((path) => path.startsWith('bin/'))) reasons.push('a supervisor change in bin/')
  const sdk = paths.filter((path) => path.startsWith('web/') || path.startsWith('extensions/ui/') || path === 'shared/extension-api.ts')
  if (sdk.length) reasons.push(`a web core or extension SDK change personal extensions build on: ${sdk.slice(0, 3).join(', ')}${sdk.length > 3 ? ` and ${sdk.length - 3} more` : ''}`)
  return reasons
}
