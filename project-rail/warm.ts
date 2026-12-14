type Ping = { at: string; data: Record<string, unknown> }

/** When the prompt cache was last renewed: @ultimate's last answer or its newest successful keep-warm ping, whichever is later. */
export function warmAt(answeredAt: number | undefined, pings: Ping[]): number | undefined {
  const times = pings.filter((ping) => !('error' in ping.data)).map((ping) => Date.parse(ping.at))
  const later = Math.max(answeredAt ?? 0, ...times)
  return later || undefined
}
