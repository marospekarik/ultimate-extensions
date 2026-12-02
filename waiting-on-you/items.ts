/** What the user owes, from MCP server states and the to-do list, as Inbox rows. Browser-safe, no Solid. */

/** The fields of `extensions/mcp/refs.ts` `McpServerStatus` this extension reads. */
export type Server = {
  name: string
  state: 'connecting' | 'connected' | 'failed' | 'off' | 'needs-sign-in'
  signingIn?: true
  missing?: string
}
/** The fields of `extensions/todos/refs.ts` `Todo` this extension reads. */
export type Todo = { id: number; text: string; owner: 'user' | 'ultimate'; at: number; done?: number }

export type Owed =
  | { key: string; kind: 'sign-in'; server: Server }
  | { key: string; kind: 'key'; server: Server; name: string }
  | { key: string; kind: 'todos'; todos: Todo[] }

/** A server waits on the user when it needs an OAuth sign-in or a `${NAME}` secret it could not find. */
export function owedServers(servers: readonly Server[] | undefined): Owed[] {
  return (servers ?? []).flatMap((server): Owed[] => {
    if (server.state === 'off') return []
    if (server.state === 'needs-sign-in' || server.signingIn) return [{ key: `mcp:${server.name}`, kind: 'sign-in', server }]
    if (server.missing) return [{ key: `mcp:${server.name}`, kind: 'key', server, name: server.missing }]
    return []
  })
}

/** This project's open to-dos for the user, as one item at most: to-dos stay in their project's list. */
export function owedTodos(todos: readonly Todo[] | undefined): Owed[] {
  const open = (todos ?? []).filter((todo) => todo.owner === 'user' && !todo.done)
  return open.length ? [{ key: 'todos', kind: 'todos', todos: open }] : []
}

/** The list row's text for one item; `since` is when an MCP server was first seen waiting. */
export function rowOf(item: Owed, since: number) {
  if (item.kind === 'todos') {
    const count = item.todos.length
    return {
      key: item.key,
      at: Math.min(...item.todos.map((todo) => todo.at)),
      tag: 'to-do',
      title: `${count} open ${count === 1 ? 'to-do' : 'to-dos'} for you`,
      gist: item.todos[0]!.text,
    }
  }
  if (item.kind === 'sign-in')
    return {
      key: item.key,
      at: since,
      tag: 'sign-in',
      title: `Sign in to the **${item.server.name}** MCP server`,
      gist: 'OAuth: agents can’t use its tools until you do',
    }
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
