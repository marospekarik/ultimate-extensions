/** @jsxImportSource @solidjs/web */
import { createEffect, createMemo, mapArray, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  actionRef,
  definePoint,
  defineWebExtension,
  events,
  keepLast,
  provide,
  ROOT,
  useAction,
  useEnabled,
  useExtensionUiState,
  writingAs,
} from '@/sdk/solid'
import { nextSince, owedServers, rowOf } from './items.ts'
import type { Owed, Server } from './items.ts'

/** The `mcp` extension's status action, declared by name: a user extension can't import its `refs.ts`. */
const StatusAction = actionRef<null, Server[]>('mcp', 'status')

/** The Inbox's `InboxItems` point (`extensions/inbox/points.web.ts`), declared by its id. */
type InboxItem = { key: string; at: number; conversation?: ConversationId; tag: string; title: string; gist?: string; pane: JSX.Element }
const InboxItems = definePoint<null, InboxItem[]>('inbox.items')

function KeyPane(props: { item: Owed }) {
  return (
    <div class="flex flex-col gap-2.5">
      <p class="font-sans text-[13px] leading-relaxed text-foreground/90">
        The <span class="font-mono text-[12px]">{props.item.server.name}</span> server’s settings use{' '}
        <span class="font-mono text-[12px]">{'${' + props.item.name + '}'}</span>, and Secrets has no value for it. Saving it
        there connects the server again.
      </p>
      <div>
        <Button class="h-7 px-2.5 text-[12px]" onClick={() => events.emit('secrets:open', { name: props.item.name })} size="sm">
          Add {props.item.name}
        </Button>
      </div>
    </div>
  )
}

/**
 * MCP servers that wait on a missing secret, as Inbox items. The MCP status carries no time, so the first time this
 * project saw a server waiting is kept in UI state as its age.
 */
function useInboxItems() {
  const mcpOn = useEnabled('mcp')
  const status = useAction(StatusAction, null, { conversation: ROOT, every: () => (mcpOn() ? 30_000 : undefined), focus: true, onError: keepLast })
  const [since, setSince] = useExtensionUiState<Record<string, number>>('since', {})
  const owed = createMemo(() => (mcpOn() ? owedServers(status.data()) : []))
  createEffect(
    () => (status.data() ? nextSince(since(), owed().map((item) => item.key), Date.now()) : undefined),
    (next) => {
      if (next) writingAs('app', () => setSince(next))
    },
  )
  const items = mapArray(
    () => owed().map((item) => item.key),
    (key) => {
      const item = createMemo(() => owed().find((each) => each.key === key))
      const pane = <Show when={item()}>{(entry) => <KeyPane item={entry()} />}</Show>
      return () => {
        const entry = item()
        if (!entry) return undefined
        return { ...rowOf(entry, since()[key] ?? Date.now()), pane } satisfies InboxItem
      }
    },
  )
  return createMemo(() => items().flatMap((read) => read() ?? []))
}

export default defineWebExtension({
  provides: [provide(InboxItems, useInboxItems)],
})
