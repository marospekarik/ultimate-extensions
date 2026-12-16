/** @jsxImportSource @solidjs/web */
import { Reply, X } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { FamilyDoc } from '@/../../extensions/models/refs.ts'
import { familyTitle } from '@/../../lib/families.shared.ts'
import {
  cn,
  column,
  defineWebExtension,
  events,
  focusComposer,
  provide,
  useDocOf,
  useUiState,
  useConversationId,
  UserView,
} from '@/sdk/solid'
import * as sdk from '@/sdk/solid'
import type { EntryRecord, Point, SolidComposerProps, SolidEntryProps } from '@/sdk/solid'
import { header, plain, quoted } from './quote.ts'

type Target = { entry: number; author: string; excerpt: string }

const useTarget = (conversation: () => number | undefined) =>
  useUiState<Target | null>(() => `ext.reply.${conversation() ?? 'none'}`, null)

const reveal = (conversationId: number, entryId: number) =>
  events.emit('ultimate:reveal-entry', { conversationId, entryId })

function ReplyAction(props: { entry: EntryRecord; text: string }) {
  const family = useDocOf(() => props.entry.conversationId, FamilyDoc)
  const [, setTarget] = useTarget(() => props.entry.conversationId)
  const agent = () => familyTitle(family()?.name ?? 'default')
  return (
    <Show when={props.text.trim()}>
      <Button
        aria-label={`Reply to message #${props.entry.id}`}
        class="h-auto rounded p-0.5 font-normal transition-colors hover:text-foreground pointer-coarse:p-2 [&_svg]:size-3 pointer-coarse:[&_svg]:size-4"
        data-reply={props.entry.id}
        onClick={() => {
          setTarget({
            entry: props.entry.id,
            author: props.entry.model?.[0]?.role === 'user' ? 'you' : agent(),
            excerpt: plain(props.text).slice(0, 80),
          })
          focusComposer()
        }}
        size={null}
        title="Reply"
        variant={null}
      >
        <Reply />
      </Button>
    </Show>
  )
}

function replyPrefix(input: () => { conversation: number | undefined }) {
  const [target, setTarget] = useTarget(() => input().conversation)
  return () => {
    const open = target()
    const id = input().conversation
    return open && id !== undefined
      ? { text: header(id, open), sent: () => setTarget(null) }
      : undefined
  }
}

function ReplyComposer(props: SolidComposerProps) {
  const conversation = useConversationId()
  const [target, setTarget] = useTarget(conversation)
  const open = createMemo(() => (conversation() === undefined ? null : target()))
  return (
    <>
      <Show when={open()}>
        {(found) => (
          <div class={cn(column(props.dock), 'pb-1.5')} data-reply-pill={found().entry}>
            <div class="flex min-w-0 items-center gap-1 rounded-md border border-l-2 border-border/70 border-l-brand/70 bg-muted/30 pr-1 font-mono text-[11px] text-muted-foreground">
              <Button
                aria-label={`Show message #${found().entry}, which this reply answers`}
                class="h-auto min-w-0 flex-1 justify-start gap-2 py-1.5 pl-2.5 text-left text-[11px] font-normal pointer-coarse:min-h-9 pointer-coarse:py-2.5"
                onClick={() => reveal(conversation()!, found().entry)}
                size={null}
                title="Show the message"
                variant={null}
              >
                <Reply class="size-3 shrink-0 text-brand" />
                <span class="shrink-0 text-foreground/80">Replying to {found().author}</span>
                <span class="min-w-0 truncate font-sans text-[12px]">{found().excerpt}</span>
              </Button>
              <Button
                aria-label="Cancel the reply"
                class="size-6 shrink-0 rounded-sm hover:bg-accent hover:text-foreground pointer-coarse:size-9"
                onClick={() => setTarget(null)}
                size={null}
                title="Cancel reply"
                variant={null}
              >
                <X class="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Show>
      {props.core}
    </>
  )
}

function ReplyInput(props: SolidEntryProps) {
  const message = () => {
    const item = props.entry.model?.[0]
    return item?.role === 'user' ? item : undefined
  }
  const reply = createMemo(() => {
    const content = message()?.content
    const first = typeof content === 'string' ? content : content?.find((b) => b.type === 'text')
    return quoted(typeof first === 'string' ? first : first?.type === 'text' ? first.text : '')
  })
  return (
    <Show when={message() && reply()} fallback={props.core}>
      {(found) => (
        <div class="mt-3 flex flex-col gap-1 first:mt-0 [&>[data-from]]:mt-0" data-reply-to={found().entry}>
          <Button
            aria-label={`Show message #${found().entry}, which this message replies to`}
            class="h-auto max-w-[min(32rem,100%)] min-w-0 self-start justify-start gap-2 rounded-md border-l-2 border-l-brand/60 bg-muted/30 py-1 pr-2.5 pl-2 text-left font-mono text-[11px] font-normal text-muted-foreground hover:bg-muted/60 hover:text-foreground pointer-coarse:py-2"
            data-reply-quote={found().entry}
            onClick={() => reveal(found().conversation, found().entry)}
            size={null}
            variant={null}
          >
            <Reply class="size-3 shrink-0 text-brand" />
            <span class="shrink-0 text-foreground/80">{found().author}</span>
            <span class="min-w-0 truncate font-sans text-[12px]">{found().excerpt}</span>
          </Button>
          <UserView entry={props.entry} message={message()!} text={found().rest} />
        </div>
      )}
    </Show>
  )
}

// `ComposerPrefix` exists only in Maros's fork; without it the reply still shows but its reference is not sent.
const ComposerPrefix = (sdk as { ComposerPrefix?: Point<unknown, unknown> }).ComposerPrefix

export default defineWebExtension({
  messageActions: [ReplyAction],
  composer: ReplyComposer,
  provides: ComposerPrefix ? [provide(ComposerPrefix, replyPrefix as never)] : [],
  entries: { 'pi.user': ReplyInput },
})
