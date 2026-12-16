/** @jsxImportSource @solidjs/web */
import { CircleAlert, Clock, Send, Users } from '@lucide/solid'
import { createMemo, createSignal, For, mapArray, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import {
  actionRef,
  api,
  defineWebExtension,
  errorMessage,
  keepLast,
  provide,
  ROOT,
  useAction,
  useUiState,
  writingAs,
} from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { MessageExtras, MessageQuestions, OptionMarks, Body, answered, cardKey, cardOf, CARDS_KEY } from '@/../../extensions/messages/ui.solid.tsx'
import type { CardState, OptionMark } from '@/../../extensions/messages/ui.solid.tsx'
import type { Message } from '@/../../extensions/messages/refs.ts'
import { InboxItems } from '@/../../extensions/inbox/points.web.ts'
import { cardMessageId, shortPicks } from './cards.ts'
import type { CardView, View } from './server.ts'

const StateAction = actionRef<null, View>('collab', 'state')
const RefreshAction = actionRef<null, View>('collab', 'refresh')
const ImageAction = actionRef<{ card: string; rev: number; n: number }, { data: string; mimeType: string }>('collab', 'image')
/** A person only: shares open card `messageId` with the partner, with the asker's picks and note. */
const ShareAction = actionRef<{ messageId: number; picks: { question: string; answer: string | string[] }[]; note?: string }, { card: string; rev: number; sent: boolean; dropped: string[] }>('collab', 'share')
/** A person only: the partner's signed answer to the shared card's revision `rev`. */
const AnswerAction = actionRef<{ card: string; rev: number; answers?: { question: string; answer: string | string[] }[]; note?: string }, { sent: boolean }>('collab', 'answer')

const row = 'flex w-full items-start gap-2 border-t border-border/60 px-3 py-2 text-left font-mono text-[0.6875rem] font-normal whitespace-normal'
const cap = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

function useView() {
  return useAction(StateAction, null, { conversation: ROOT, every: 30_000, focus: true, onError: keepLast })
}

function Line(props: { icon: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={`${row} ${props.class ?? 'text-muted-foreground'}`} data-collab-line>
      <span class="flex h-4 shrink-0 items-center">{props.icon}</span>
      <span class="min-w-0 flex-1 leading-4">{props.children}</span>
    </div>
  )
}

/** Under each open card of an enabled project: "Ask vavo too", then what is shared and what the partner answered. */
function AskToo(props: { message: Message }) {
  const view = useView()
  const [cards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const open = () => props.message.to === 'user' && props.message.reply && props.message.state === 'delivered' && props.message.id > 0
  const shared = () => view.data()?.outgoing[String(props.message.id)]
  const draft = () => cardOf(cards(), cardKey(props.message.id), props.message.questions ?? [])
  const picks = () => answered(props.message.questions ?? [], draft().drafts)
  const changed = () => {
    const s = shared()
    return !!s && (JSON.stringify(s.picks) !== JSON.stringify(picks()) || (s.note ?? '') !== draft().note.trim())
  }
  const share = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const note = draft().note.trim()
      await api.action(ShareAction, { messageId: props.message.id, picks: picks(), ...(note ? { note } : {}) }, { conversationId: ROOT })
      await view.refetch()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  const partner = () => cap(view.data()?.partner ?? 'partner')
  return (
    <Show when={open() && view.data()?.enabled && (props.message.questions?.length ?? 0) > 0}>
      <Show
        when={shared()}
        fallback={
          <div class={`${row} items-center`} data-collab-ask>
            <Users class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 text-muted-foreground">Decide it together: {partner()} gets this card with your picks and note.</span>
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-[12px] max-md:h-11" disabled={busy() || !!view.data()?.setup.length} onClick={share} data-agent-confirm="Sends this card and your picks to your partner">
              <Send class="size-3" /> Ask {view.data()?.partner ?? 'partner'} too
            </Button>
          </div>
        }
      >
        {(card) => (
          <>
            <Line icon={<Users class="size-3 text-brand" />}>
              Sent to {view.data()?.partner}
              <Show when={card().picks.length}> · your picks: {shortPicks(card().questions, card().picks)}</Show>
              <Show when={!card().theirs}> · waiting for {view.data()?.partner}</Show>
              <Show when={changed()}>
                {' · '}
                <button type="button" class="underline underline-offset-2 hover:text-foreground disabled:opacity-50" disabled={busy()} onClick={share}>
                  Update for {view.data()?.partner}
                </button>
              </Show>
            </Line>
            <Show when={card().theirs}>
              {(theirs) => (
                <Line icon={<Users class="size-3 text-emerald-600 dark:text-emerald-400" />} class="text-foreground">
                  <span class="font-semibold">{partner()} answered</span>
                  <span class="text-muted-foreground"> · marked on the options</span>
                  <Show when={theirs().note}> · “{theirs().note}”</Show>
                  <span class="text-muted-foreground"> · signed · press Send to send both</span>
                </Line>
              )}
            </Show>
            <Show when={card().refused}>
              <Line icon={<CircleAlert class="size-3 text-error" />} class="text-error">
                An answer was refused: {card().refused}
              </Line>
            </Show>
          </>
        )}
      </Show>
      <Show when={view.data()?.setup.length && !shared()}>
        <Line icon={<CircleAlert class="size-3 text-amber-600" />}>Collab setup: {view.data()!.setup.join(' · ')}</Line>
      </Show>
      <Show when={error()}>
        <Line icon={<CircleAlert class="size-3 text-error" />} class="text-error">
          {error()}
        </Line>
      </Show>
    </Show>
  )
}

function Images(props: { card: CardView }) {
  return (
    <Show when={props.card.images.length}>
      <div class="flex flex-wrap gap-2 border-t border-border/60 px-3 py-2">
        <For each={props.card.images}>
          {(_, n) => {
            const image = useAction(ImageAction, () => ({ card: props.card.card, rev: props.card.rev, n: n() }), { conversation: ROOT })
            return <Show when={image.data()}>{(img) => <ToolImage alt={`Shared image ${n() + 1}`} image={img()} />}</Show>
          }}
        </For>
      </div>
    </Show>
  )
}

/** The other person's picks, marked on the options of the card they belong to, on either side. */
function useMarks(input: () => { message: Message }): () => OptionMark[] {
  const view = useView()
  return () => {
    const v = view.data()
    const id = input().message.id
    if (!v) return []
    const sent = v.outgoing[String(id)]
    if (sent?.theirs) return [{ who: v.partner ?? '', answers: sent.theirs.answers }]
    const got = v.incoming.find((c) => cardMessageId(c.card) === id)
    return got?.picks.length ? [{ who: got.from, answers: got.picks }] : []
  }
}

/** The partner's side: the real answer card, answering to the channel. */
function Pane(props: { card: CardView; partner: string; refresh: () => Promise<unknown> }) {
  const id = () => cardMessageId(props.card.card)
  const message = (): Message => ({
    id: id(),
    from: 'user',
    to: 'user',
    text: props.card.text,
    at: Date.parse(props.card.at),
    reply: true,
    state: 'delivered',
    questions: props.card.questions,
  })
  const [, setCards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const answer = async (reply: { answers?: { question: string; answer: string | string[] }[]; note?: string }) => {
    await api.action(AnswerAction, { card: props.card.card, rev: props.card.rev, ...reply }, { conversationId: ROOT })
    writingAs('app', () =>
      setCards((old) => {
        const { [cardKey(id())]: _, ...rest } = old
        return rest
      }),
    )
    await props.refresh()
  }
  return (
    <div class="flex min-w-0 flex-col gap-3" data-collab-pane={props.card.card}>
      <p class="font-mono text-[0.6875rem] text-muted-foreground">
        {props.card.project} · {props.card.branch} · revision {props.card.rev}
      </p>
      <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
        <Body text={props.card.text} />
        <Images card={props.card} />
        <Show when={props.card.dropped?.length}>
          <Line icon={<CircleAlert class="size-3" />}>Not shared: {props.card.dropped!.join(', ')}</Line>
        </Show>
        <Line icon={<Users class="size-3 text-brand" />} class="text-foreground">
          <span class="font-semibold">{cap(props.card.from)}’s picks</span>
          <span class="text-muted-foreground"> are marked on the options</span>
          <Show when={props.card.note}> · note: “{props.card.note}”</Show>
        </Line>
        <Show when={props.card.reminder}>
          <Line icon={<Clock class="size-3 text-amber-600" />} class="text-amber-700 dark:text-amber-300">
            {props.card.reminder}: {cap(props.card.from)} waits for your answer
          </Line>
        </Show>
        <MessageQuestions message={message()} answerWith={answer} sendLabel={`Send to ${props.card.from}`} />
      </div>
    </div>
  )
}

function useInboxItems() {
  const view = useView()
  const refresh = () => api.action(RefreshAction, null, { conversationId: ROOT }).then(() => view.refetch())
  const open = createMemo(() => (view.data()?.incoming ?? []).map((c) => `${c.card}@${c.rev}`))
  const items = mapArray(open, (key) => {
    const card = createMemo(() => view.data()?.incoming.find((c) => `${c.card}@${c.rev}` === key))
    const pane = <Show when={card()}>{(c) => <Pane card={c()} partner={view.data()?.partner ?? ''} refresh={refresh} />}</Show>
    return () => {
      const c = card()
      if (!c) return undefined
      const first = c.questions[0]?.text ?? c.text.split('\n')[0] ?? ''
      return {
        key: `collab:${c.card}`,
        at: Date.parse(c.at),
        conversation: undefined as ConversationId | undefined,
        tag: 'joint',
        title: `${cap(c.from)} asks: ${first}`,
        gist: c.reminder ? `${c.reminder} · ${c.project}` : `${c.project} · ${cap(c.from)} picked ${shortPicks(c.questions, c.picks) || 'nothing yet'}`,
        pane,
      }
    }
  })
  return createMemo(() => items().flatMap((read) => read() ?? []))
}

/** The note that joined the user's reply in the branch: the partner's answer, as the agent read it. */
function JoinedNote(props: SolidEntryProps) {
  const text = () => (props.entry.data as { text?: string } | undefined)?.text ?? ''
  return (
    <div class="my-1 overflow-hidden rounded-lg border border-border/70 bg-card/60" data-collab-note>
      <Line icon={<Users class="size-3 text-brand" />} class="border-t-0 text-foreground">
        <span class="whitespace-pre-wrap">{text()}</span>
      </Line>
    </div>
  )
}

export default defineWebExtension({
  provides: [provide(MessageExtras, AskToo), provide(OptionMarks, useMarks), provide(InboxItems, useInboxItems)],
  entries: { 'collab.note': JoinedNote },
})
