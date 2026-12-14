/** @jsxImportSource @solidjs/web */
import { Reply, X } from '@lucide/solid'
import { createMemo, createSignal, onCleanup, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  composerDraft,
  defineWebExtension,
  events,
  fillComposer,
  focusComposer,
  useConversationId,
  UserView,
} from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { quoted, withQuote } from './quote.ts'

const reveal = (conversationId: number, entryId: number) =>
  events.emit('ultimate:reveal-entry', { conversationId, entryId })

function ReplyAction(props: { entry: { id: number; conversationId: number; model?: { role: string }[] }; text: string }) {
  return (
    <Show when={props.text.trim()}>
      <Button
        aria-label={`Reply to message #${props.entry.id}`}
        class="h-auto rounded p-0.5 font-normal transition-colors hover:text-foreground pointer-coarse:p-2 [&_svg]:size-3 pointer-coarse:[&_svg]:size-4"
        data-reply={props.entry.id}
        onClick={() => {
          const id = props.entry.conversationId
          fillComposer(
            id,
            withQuote(composerDraft(id).text, {
              conversation: id,
              entry: props.entry.id,
              author: props.entry.model?.[0]?.role === 'user' ? 'you' : 'agent',
              text: props.text,
            }),
          )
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

function ReplyPill() {
  const conversation = useConversationId()
  const [text, setText] = createSignal('')
  const sync = (id: number | undefined) => setText(id === undefined ? '' : composerDraft(id).text)
  const draft = createMemo(() => {
    const id = conversation()
    sync(id)
    if (id === undefined) return undefined
    const stop = composerDraft(id).subscribe(() => sync(id))
    onCleanup(stop)
    return id
  })
  const open = () => (draft() === undefined ? undefined : quoted(text()))
  return (
    <Show when={open()}>
      {(quote) => (
        <div
          class="flex h-auto min-w-0 flex-1 items-center gap-1 rounded-md border border-l-2 border-border/70 border-l-brand/70 bg-muted/30 pr-1 font-mono text-[11px] text-muted-foreground"
          data-reply-pill={quote().entry}
        >
          <Button
            aria-label={`Show message #${quote().entry}, which this reply answers`}
            class="h-auto min-w-0 flex-1 justify-start gap-2 py-0.5 pl-2 text-left text-[11px] font-normal pointer-coarse:py-2"
            onClick={() => reveal(quote().conversation, quote().entry)}
            size={null}
            variant={null}
          >
            <Reply class="size-3 shrink-0 text-brand" />
            <span class="shrink-0 text-foreground/80">{quote().author}</span>
            <span class="min-w-0 truncate font-sans text-[12px]">{quote().excerpt}</span>
          </Button>
          <Button
            aria-label="Cancel the reply"
            class="size-5 shrink-0 rounded-sm hover:bg-accent hover:text-foreground pointer-coarse:size-9"
            onClick={() => fillComposer(draft()!, quoted(text())!.rest)}
            size={null}
            title="Cancel reply"
            variant={null}
          >
            <X class="size-3.5" />
          </Button>
        </div>
      )}
    </Show>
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

export default defineWebExtension({
  messageActions: [ReplyAction],
  slots: { 'composer.top': [ReplyPill] },
  entries: { 'pi.user': ReplyInput },
})
