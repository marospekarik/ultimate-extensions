![An MCP key waiting in the Inbox](screenshot.webp)

Puts MCP servers that miss a secret into the Inbox.

## What it adds

The Inbox already lists open question cards and your own to-dos, and `secret-request` adds key requests from every
project. This adds, through the Inbox's `inbox.items` point (declared by its id, since a user extension can't import
the Inbox):

- **MCP key** (`mcp:<server>`, tag `key`): a server whose `${NAME}` secret is missing. **Add NAME** opens Secrets at it.

The MCP status carries no time, so an item's age is when this project's UI first saw it waiting, kept in the UI state
key `ext.waiting-on-you.since`. The status is read every 30 s and on focus. Nothing shows while `mcp` is off.

## Tests

`node --test test/*.test.ts` in this folder.
