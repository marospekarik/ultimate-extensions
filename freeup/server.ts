/**
 * Free up: lists what is safe to stop on this machine (idle containers, side services, other projects' Ultimate units,
 * stale tool processes) and stops the ones the user ticks. The browser sends ids only; the server rebuilds the list.
 */
import { readFile } from 'node:fs/promises'
import { defineExtension } from '@earendil-works/pi-durable'
import { availableMb, candidates, stop } from './freeup.ts'

async function ownUnit(): Promise<string> {
  const cgroup = (await readFile('/proc/self/cgroup', 'utf8')).trim().split('\n').at(-1)!.split('/').at(-1)!
  return cgroup.startsWith('ultimate@') ? cgroup : ''
}

export const actions = {
  async list() {
    const items = (await candidates(undefined, await ownUnit())).map(({ stop: _stop, ...item }) => item)
    return { items, availableMb: await availableMb() }
  },
  async stop(args: unknown) {
    const ids = (args as { ids?: unknown } | null)?.ids
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new Error('ids must be a list of strings')
    return stop(ids, undefined, await ownUnit())
  },
}

export default function freeup() {
  return defineExtension({ name: 'freeup' })
}
