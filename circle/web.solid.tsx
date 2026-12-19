/** @jsxImportSource @solidjs/web */
import { CircleAlert, Clock, Send, Users, X } from '@lucide/solid'
import { createMemo, createSignal, For, mapArray, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { actionRef, api, defineWebExtension, errorMessage, keepLast, provide, ROOT, useAction, useEvents, useUiState, writingAs } from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { MessageExtras, MessageQuestions, OptionMarks, Body, answered, cardKey, cardOf, CARDS_KEY } from '@/../../extensions/messages/ui.solid.tsx'
import type { CardState, OptionMark } from '@/../../extensions/messages/ui.solid.tsx'
import type { Message } from '@/../../extensions/messages/refs.ts'
import { InboxItems } from '@/../../extensions/inbox/points.web.ts'
import { cardMessageId, RULES, shortPicks } from './records.ts'
import type { Answer, Rule } from './records.ts'
import { CircleChanged } from './refs.ts'
import type { CardView, View } from './server.ts'

const StateAction = actionRef<null, View>('circle', 'state')
const ImageAction = actionRef<{ card: string; n: number }, { data: string; mimeType: string }>('circle', 'image')
/** A person only: a draft brief from the asking branch. */
const BriefAction = actionRef<{ messageId: number }, { brief: string }>('circle', 'brief')
/** A person only: seals open card `messageId` for every member and sends it with the reviewed brief and the rule. */
const ShareAction = actionRef<{ messageId: number; picks: Answer[]; note?: string; brief: string; rule: Rule }, { card: string; sent: boolean; dropped: string[] }>('circle', 'share')
/** A person only: this member's signed answer. */
const AnswerAction = actionRef<{ card: string; answers?: Answer[]; note?: string }, { sent: boolean }>('circle', 'answer')

const row = 'flex w-full items-start gap-2 border-t border-border/60 px-3 py-2 text-left font-mono text-[0.6875rem] font-normal whitespace-normal'
const cap = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

function useView() {
  const changes = useEvents({ events: [CircleChanged], limit: 1 })
  return useAction(StateAction, null, { conversation: ROOT, on: () => changes()?.[0]?.id, every: 60_000, focus: true, onError: keepLast })
}

function Line(props: { icon: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={`${row} ${props.class ?? 'text-muted-foreground'}`} data-circle-line>
      <span class="flex h-4 shrink-0 items-center">{props.icon}</span>
      <span class="min-w-0 flex-1 leading-4">{props.children}</span>
    </div>
  )
}

const others = (v: View | undefined) => (v?.members ?? []).map((m) => m.name).filter((n) => n !== v?.me)

/** Under each open card of an enabled project: "Ask the circle", the brief review, then who answered. */
function AskCircle(props: { message: Message }) {
  const view = useView()
  const [cards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const [step, setStep] = createSignal<'idle' | 'writing' | 'review' | 'sending'>('idle')
  const [brief, setBrief] = createSignal('')
  const [rule, setRule] = createSignal<Rule>('all')
  const [error, setError] = createSignal<string>()
  const open = () => props.message.to === 'user' && props.message.reply && props.message.state === 'delivered' && props.message.id > 0
  const shared = () => view.data()?.outgoing[String(props.message.id)]
  const draft = () => cardOf(cards(), cardKey(props.message.id), props.message.questions ?? [])
  const run = async (work: () => Promise<void>, back: 'idle' | 'review') => {
    setError(undefined)
    try {
      await work()
    } catch (failure) {
      setError(errorMessage(failure))
      setStep(back)
    }
  }
  const start = () =>
    run(async () => {
      setStep('writing')
      const { brief } = await api.action(BriefAction, { messageId: props.message.id }, { conversationId: ROOT })
      setBrief(brief)
      setStep('review')
    }, 'idle')
  const send = () =>
    run(async () => {
      setStep('sending')
      const note = draft().note.trim()
      const picks = answered(props.message.questions ?? [], draft().drafts)
      await api.action(ShareAction, { messageId: props.message.id, picks, ...(note ? { note } : {}), brief: brief(), rule: rule() }, { conversationId: ROOT })
      await view.refetch()
      setStep('idle')
    }, 'review')
  const names = () => others(view.data()).map(cap).join(', ')
  return (
    <Show when={open() && view.data()?.enabled && (props.message.questions?.length ?? 0) > 0}>
      <Show when={shared()} fallback={
        <Show when={step() === 'review' || step() === 'sending'} fallback={
          <div class={`${row} items-center`} data-circle-ask>
            <Users class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 text-muted-foreground">
              {step() === 'writing' ? 'Writing a brief from the branch…' : `Decide it with the circle: ${names() || 'the others'} get this card and a brief.`}
            </span>
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-[12px] max-md:h-11" disabled={step() !== 'idle' || !!view.data()?.setup.length || !others(view.data()).length} onClick={start} data-agent-confirm="Writes a brief to send this card to the circle">
              <Users class="size-3" /> Ask the circle
            </Button>
          </div>
        }>
          <div class="flex flex-col gap-2 border-t border-border/60 px-3 py-2.5" data-circle-review>
            <div class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
              <Users class="size-3 text-brand" />
              <span class="flex-1">Brief for {names()} · check it before it goes: it leaves this machine, encrypted</span>
              <button type="button" aria-label="Cancel" class="rounded p-1 hover:text-foreground max-md:p-2.5" onClick={() => setStep('idle')}>
                <X class="size-3.5" />
              </button>
            </div>
            <Textarea aria-label="Brief" class="min-h-32 font-mono text-[0.75rem] leading-relaxed" value={brief()} onValueChange={setBrief} />
            <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
              <span>Continue when</span>
              <SegmentedControl<Rule> aria-label="Continue when" bind={[rule, setRule]}>
                <For each={Object.keys(RULES) as Rule[]}>{(r) => <SegmentedControlItem value={r} class="max-md:h-9">{r === 'all' ? 'all answered' : r === 'any' ? 'any one' : 'majority'}</SegmentedControlItem>}</For>
              </SegmentedControl>
              <span class="flex-1" />
              <Button size="sm" class="h-7 px-2.5 text-[12px] max-md:h-11" disabled={step() === 'sending' || !brief().trim()} onClick={send} data-agent-confirm="Sends this card, your picks and the brief to every member of the circle">
                <Send class="size-3" /> {step() === 'sending' ? 'Sending…' : 'Send to the circle'}
              </Button>
            </div>
          </div>
        </Show>
      }>
        {(card) => <Status card={card()} rule={card().rule} />}
      </Show>
      <Show when={view.data()?.setup.length && !shared()}>
        <Line icon={<CircleAlert class="size-3 text-amber-600" />}>Circle setup: {view.data()!.setup.join(' · ')}</Line>
      </Show>
      <Show when={error()}>
        <Line icon={<CircleAlert class="size-3 text-error" />} class="text-error">{error()}</Line>
      </Show>
    </Show>
  )
}

function Status(props: { card: CardView; rule: Rule }) {
  const waiting = () => props.card.asked.filter((n) => !props.card.answers.some((a) => a.by === n))
  return (
    <>
      <Line icon={<Users class="size-3 text-brand" />}>
        With the circle · continues when {RULES[props.rule].toLowerCase()}
        <Show when={props.card.answers.length}> · answered: {props.card.answers.map((a) => cap(a.by)).join(', ')}</Show>
        <Show when={waiting().length}> · waiting for {waiting().map(cap).join(', ')}</Show>
      </Line>
      <For each={props.card.answers.filter((a) => a.note)}>
        {(a) => <Line icon={<Users class="size-3 text-emerald-600 dark:text-emerald-400" />} class="text-foreground">{cap(a.by)}: “{a.note}”</Line>}
      </For>
    </>
  )
}

function Images(props: { card: CardView }) {
  return (
    <Show when={props.card.images}>
      <div class="flex flex-wrap gap-2 border-t border-border/60 px-3 py-2">
        <For each={Array.from({ length: props.card.images }, (_, i) => i)}>
          {(n) => {
            const image = useAction(ImageAction, () => ({ card: props.card.card, n: n() }), { conversation: ROOT })
            return <Show when={image.data()}>{(img) => <ToolImage alt={`Shared image ${n() + 1}`} image={img()} />}</Show>
          }}
        </For>
      </div>
    </Show>
  )
}

/** Everyone's picks on the options, shown to the asker at once and to a member only after he answered. */
function useMarks(input: () => { message: Message }): () => OptionMark[] {
  const view = useView()
  return () => {
    const v = view.data()
    const id = input().message.id
    if (!v) return []
    const sent = v.outgoing[String(id)]
    if (sent) return sent.answers.map((a) => ({ who: a.by, answers: a.answers }))
    const got = v.incoming.find((c) => cardMessageId(c.card) === id)
    if (!got?.mine) return []
    return [{ who: got.from, answers: got.body.picks }, ...got.answers.filter((a) => a.by !== v.me).map((a) => ({ who: a.by, answers: a.answers }))]
  }
}

/** A member's side: the brief, the card and the real answer card, answering to the relay. */
function Pane(props: { card: View['incoming'][number] }) {
  const id = () => cardMessageId(props.card.card)
  const message = (): Message => ({ id: id(), from: 'user', to: 'user', text: props.card.body.text, at: Date.parse(props.card.at), reply: true, state: 'delivered', questions: props.card.body.questions })
  const [, setCards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const answer = async (reply: { answers?: Answer[]; note?: string }) => {
    await api.action(AnswerAction, { card: props.card.card, ...reply }, { conversationId: ROOT })
    writingAs('app', () => setCards((old) => {
      const { [cardKey(id())]: _, ...rest } = old
      return rest
    }))
  }
  const others = () => props.card.asked.filter((n) => n !== props.card.mine?.by)
  return (
    <div class="flex min-w-0 flex-col gap-3" data-circle-pane={props.card.card}>
      <p class="font-mono text-[0.6875rem] text-muted-foreground">
        {cap(props.card.from)} asks the circle · {props.card.body.project} · {props.card.body.branch} · continues when {RULES[props.card.body.rule].toLowerCase()}
      </p>
      <div class="overflow-hidden rounded-lg border border-brand/30 bg-brand/5" data-circle-brief>
        <p class="px-3 pt-2.5 font-mono text-[0.6875rem] text-brand">Brief from {cap(props.card.from)}’s branch</p>
        <div class="px-3 pb-3 text-[0.8125rem] leading-relaxed"><Markdown text={props.card.body.brief} /></div>
      </div>
      <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
        <Body text={props.card.body.text} />
        <Images card={props.card} />
        <Show when={props.card.body.dropped?.length}>
          <Line icon={<CircleAlert class="size-3" />}>Not shared: {props.card.body.dropped!.join(', ')}</Line>
        </Show>
        <Show when={props.card.mine} fallback={
          <Line icon={<Clock class="size-3" />}>The others’ picks show after you answer</Line>
        }>
          {(mine) => (
            <Line icon={<Users class="size-3 text-emerald-600 dark:text-emerald-400" />} class="text-foreground">
              You answered {shortPicks(props.card.body.questions, mine().answers)} · picks are marked on the options
              <Show when={props.card.body.note}> · {cap(props.card.from)}: “{props.card.body.note}”</Show>
              <For each={props.card.answers.filter((a) => a.by !== mine().by && a.note)}>{(a) => <> · {cap(a.by)}: “{a.note}”</>}</For>
              <Show when={others().filter((n) => !props.card.answers.some((a) => a.by === n)).length}>
                {' · waiting for '}{others().filter((n) => !props.card.answers.some((a) => a.by === n)).map(cap).join(', ')}
              </Show>
            </Line>
          )}
        </Show>
        <Show when={!props.card.mine}>
          <MessageQuestions message={message()} answerWith={answer} sendLabel={`Send to the circle`} />
        </Show>
      </div>
    </div>
  )
}

function useInboxItems() {
  const view = useView()
  const open = createMemo(() => (view.data()?.incoming ?? []).filter((c) => !c.mine).map((c) => c.card))
  const items = mapArray(open, (key) => {
    const card = createMemo(() => view.data()?.incoming.find((c) => c.card === key))
    const pane = <Show when={card()}>{(c) => <Pane card={c()} />}</Show>
    return () => {
      const c = card()
      if (!c) return undefined
      return {
        key: `circle:${c.card}`,
        at: Date.parse(c.at),
        conversation: undefined as ConversationId | undefined,
        tag: 'circle',
        title: `${cap(c.from)} asks the circle: ${c.body.questions[0]?.text ?? c.body.text.split('\n')[0] ?? ''}`,
        gist: `${c.body.project} · ${c.body.brief.replace(/[#*_`>-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140)}`,
        pane,
      }
    }
  })
  return createMemo(() => items().flatMap((read) => read() ?? []))
}

/** The circle's answers as the asking branch read them. */
function JoinedNote(props: SolidEntryProps) {
  const text = () => (props.entry.data as { text?: string } | undefined)?.text ?? ''
  return (
    <div class="my-1 overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-note>
      <Line icon={<Users class="size-3 text-brand" />} class="border-t-0 text-foreground">
        <span class="whitespace-pre-wrap">{text()}</span>
      </Line>
    </div>
  )
}

export default defineWebExtension({
  provides: [provide(MessageExtras, AskCircle), provide(OptionMarks, useMarks), provide(InboxItems, useInboxItems)],
  entries: { 'circle.note': JoinedNote },
})
