/** The hub's catch-up brief as its tile shows it: present only while it is unread. */
export type Brief = { since: number; count: number }

/** Reads the hub extension's `status` answer; undefined when it is missing, malformed or read. */
export function unreadBrief(status: unknown): Brief | undefined {
  const brief = (status as { brief?: { unread?: unknown; since?: unknown; count?: unknown } } | undefined)?.brief
  if (brief?.unread !== true || typeof brief.since !== 'number' || typeof brief.count !== 'number') return undefined
  return { since: brief.since, count: brief.count }
}
