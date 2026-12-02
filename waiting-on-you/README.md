Puts what else waits on you into the Inbox: MCP servers that need a sign-in or a missing key, and your own open to-dos.

## What it adds

The Inbox already lists open question cards, and `secret-request` adds key requests from every project. This adds,
through the Inbox's `inbox.items` point (declared by its id, since a user extension can't import the Inbox):

- **MCP sign-in** (`mcp:<server>`, tag `sign-in`): a server the `mcp` extension reports as `needs-sign-in`, such as an
  OAuth server without a stored token. Its pane has **Sign in** (opens the server's page in a new tab) and, once a
  sign-in started, the field to paste the redirect address on a phone, as in the `mcp` chip.
- **MCP key** (`mcp:<server>`, tag `key`): a server whose `${NAME}` secret is missing. **Add NAME** opens Secrets at it.
- **Your to-dos** (`todos`, tag `to-do`): one row, "N open to-dos for you", when this project's list has open to-dos
  with owner `user`, aged by the oldest. To-dos belong to their project, so another project's never show here. The
  pane lists them, each with its age and **Done**; **Open To-dos** shows the panel.

A server switched off in this project is not listed. The MCP status carries no time, so an MCP item's age is when this
project's UI first saw it waiting, kept in the UI state key `ext.waiting-on-you.since`. The status is read every 30 s
and on focus; to-dos are live from their document. Each part is left out while its extension (`mcp`, `todos`) is off.

The To-dos panel's "For you" row counts provided items in its `Inbox · N`, so the to-do row adds one there.

## Tests

`node --test test/*.test.ts` in this folder.
