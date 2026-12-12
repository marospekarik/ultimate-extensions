/** What the user owes from MCP server states, as Inbox rows. Browser-safe, no Solid. */

/** The fields of `extensions/mcp/refs.ts` `McpServerStatus` this extension reads. */
export type Server = {
  name: string
  state: 'connecting' | 'connected' | 'failed'
  missing?: string
}

export type Owed = { key: string; server: Server; name: string }

/** A server waits on the user when its settings use a `${NAME}` secret it could not find. */
export function owedServers(servers: readonly Server[] | undefined): Owed[] {
  return (servers ?? []).flatMap((server): Owed[] =>
    server.missing ? [{ key: `mcp:${server.name}`, server, name: server.missing }] : [],
  )
}

/** The list row's text for one item; `since` is when the server was first seen waiting. */
export function rowOf(item: Owed, since: number) {
  return {
    key: item.key,
    at: since,
    tag: 'key',
    title: `Add \`${item.name}\` for the **${item.server.name}** MCP server`,
    gist: `${item.name} is missing from Secrets`,
  }
}

/**
 * The first-seen times kept for MCP items: keeps known ones, stamps new ones with `now`, drops the ones that stopped
 * waiting. Returns `undefined` when nothing changed, so no write happens.
 */
export function nextSince(since: Record<string, number>, keys: readonly string[], now: number) {
  const next = Object.fromEntries(keys.map((key) => [key, since[key] ?? now]))
  const same = keys.length === Object.keys(since).length && keys.every((key) => since[key] !== undefined)
  return same ? undefined : next
}
