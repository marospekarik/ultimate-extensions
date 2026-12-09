/**
 * Antigravity's usage, from `agy usage --json`: the CLI answers from its login with no model call. The answer's
 * `command.data.groups` hold model groups (`Gemini Models`, `Claude and GPT models`), each with `buckets` of a
 * `window` (`5h`, `weekly`), the `remaining_fraction` and the `reset_time` (ISO, absent while the window is untouched).
 */
import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { UsageWindow } from './refs.ts'

export type Group = { name: string; windows: UsageWindow[] }
/** What a successful reading holds: every group, the first (Gemini, where Neon runs) shown on the row. */
export type Snapshot = { at: number; groups: Group[] }

export type Result = { ok: true; snapshot: Snapshot } | { ok: false; problem: string }

const ORDER = ['5h', 'weekly']

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** The groups one `agy usage --json` answer carries, each with its 5-hour window before its weekly one. */
export function groups(body: unknown): Group[] {
  const data = isObject(body) && isObject(body.command) ? body.command.data : undefined
  const found: Group[] = []
  for (const group of isObject(data) && Array.isArray(data.groups) ? data.groups : []) {
    if (!isObject(group) || typeof group.name !== 'string' || !Array.isArray(group.buckets)) continue
    const windows: UsageWindow[] = []
    for (const bucket of group.buckets.toSorted(
      (a, b) => ORDER.indexOf(String(a?.window)) - ORDER.indexOf(String(b?.window)),
    )) {
      if (!isObject(bucket) || typeof bucket.remaining_fraction !== 'number') continue
      const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN
      windows.push({
        key: String(bucket.id ?? bucket.window),
        label: bucket.window === 'weekly' ? 'week' : String(bucket.window),
        used: Math.min(1, Math.max(0, 1 - bucket.remaining_fraction)),
        ...(Number.isNaN(reset) ? {} : { resetsAt: reset }),
      })
    }
    if (windows.length) found.push({ name: group.name, windows })
  }
  return found
}

/** Whether an `agy` binary is on the server's PATH. */
export async function installed(path = process.env.PATH ?? ''): Promise<boolean> {
  for (const directory of path.split(delimiter)) {
    if (await access(join(directory, 'agy'), constants.X_OK).then(() => true, () => false)) return true
  }
  return false
}

/** Runs `agy usage --json` with a 15 s limit. */
export function fetchAntigravity(now = Date.now()): Promise<Result> {
  return new Promise((resolve) => {
    execFile('agy', ['usage', '--json'], { timeout: 15_000, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) {
        resolve({ ok: false, problem: error.killed ? 'agy did not answer' : 'agy usage failed' })
        return
      }
      try {
        const found = groups(JSON.parse(stdout))
        resolve(
          found.length
            ? { ok: true, snapshot: { at: now, groups: found } }
            : { ok: false, problem: 'agy answered without a usage report' },
        )
      } catch {
        resolve({ ok: false, problem: 'agy answered without a usage report' })
      }
    })
  })
}
