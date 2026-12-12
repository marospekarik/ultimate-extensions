import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'

type Summary = { id: number; label?: string; inputAt?: number; answerAt?: number }
type Host = {
  conversations(): Summary[]
  doc(kind: string): unknown
  harness(): { snapshot(doc: unknown, id: number, context: unknown): Promise<unknown> }
  resource<T>(key: string, create: () => T): T
}
type Run = { agent: string; at?: number }
export type Usage = Record<string, { count: number; lastAt?: number }>

const agentFrom = (profile: { definition?: string; adhoc?: true } | undefined, label?: string) =>
  profile?.definition ?? (profile?.adhoc ? null : (label ?? null))

/**
 * The agent each conversation ran as: the definition that configured it (its
 * `ultimate.agent-profile`), else its label for a branch, which runs as `coordinator` without one; null for an agent
 * made on the fly. A conversation's agent never changes, so it is read once and kept for the life of the process.
 */
async function activeRuns(host: Host): Promise<Run[]> {
  const known = host.resource('agent-usage.agents', () => new Map<number, string | null>())
  const token = host.doc('ultimate.agent-profile')
  const runs: Run[] = []
  for (const summary of host.conversations()) {
    if (!known.has(summary.id)) {
      const profile = token
        ? ((await host.harness().snapshot(token, summary.id, context)) as Parameters<
            typeof agentFrom
          >[0])
        : undefined
      known.set(summary.id, agentFrom(profile ?? undefined, summary.label))
    }
    const agent = known.get(summary.id)
    if (agent)
      runs.push({ agent, at: Math.max(summary.inputAt ?? 0, summary.answerAt ?? 0) || undefined })
  }
  return runs
}

export const actions = {
  async usage(_args: unknown, { host }: { host: Host }): Promise<Usage> {
    const usage: Usage = {}
    for (const { agent, at } of await activeRuns(host)) {
      const entry = (usage[agent] ??= { count: 0 })
      entry.count++
      if (at && (!entry.lastAt || at > entry.lastAt)) entry.lastAt = at
    }
    return usage
  },
}

export default defineExtension({ name: 'agent-usage' })
