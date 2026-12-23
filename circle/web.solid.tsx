/** @jsxImportSource @solidjs/web */
import { Bot, Check, Inbox, MessageSquare, CircleAlert, Clock, Copy, Crown, Download, FileText, Fingerprint, KeyRound, LogIn, LogOut, Send, Share, ShieldCheck, Undo2, Users, X } from '@lucide/solid'
import { createMemo, createSignal, For, mapArray, onSettled, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input, Textarea } from '@/components/ui/input.solid.tsx'
import { CopyValue } from '@/components/ui/copy-value.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Checkbox } from '@/components/ui/checkbox.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { actionRef, api, definePoint, defineWebExtension, errorMessage, keepLast, provide, ROOT, useAction, useCopy, useEvents, useUiState, writingAs } from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import type { ActionRef } from '@/../../shared/extension-api.ts'
import { MessageExtras, MessageQuestions, Body, answered, cardKey, cardOf, CARDS_KEY } from '@/../../extensions/messages/ui.solid.tsx'
import type { CardState } from '@/../../extensions/messages/ui.solid.tsx'
import type { Message } from '@/../../extensions/messages/refs.ts'
import { InboxItems } from '@/../../extensions/inbox/points.web.ts'
import { openSettings, settingsSection } from '@/../../extensions/settings/ui.solid.tsx'
import { ListAction } from '@/../../extensions/projects/refs.ts'
import { projectHref } from '@/../../extensions/projects/ui.solid.tsx'
import { cardMessageId, decidesText, PASSKEY_NEED, POLICY_SWITCHES, RULES, sendWarning, shortPicks } from './records.ts'
import type { Answer, Passkey, PasskeyNeed, Policy, Release, Rule, Share as ShareSwitches, Status, StatusBody, StatusPart, Team, TeamRow } from './records.ts'
import { CircleChanged } from './refs.ts'
import type { Role } from './invite.ts'
import type { ActivityRow, AskView, CardView, DecisionView, Draft, Hub, Person, Scope, View } from './server.ts'

const StateAction = actionRef<null, View>('circle', 'state')
const ImageAction = actionRef<{ card: string; n: number }, { data: string; mimeType: string }>('circle', 'image')
/** A person only: a draft brief from the asking branch. */
const BriefAction = actionRef<{ messageId: number }, { brief: string }>('circle', 'brief')
/** A person only: seals open card `messageId` for every member and sends it with the reviewed brief and the rule. */
const ShareAction = actionRef<{ messageId: number; picks: Answer[]; note?: string; brief: string; rule: Rule; dueHours?: number; decider?: string; tag?: 'money' | 'contract' }, { card: string; sent: boolean; dropped: string[] }>('circle', 'share')
/** A person only: this member's signed answer. */
const AnswerAction = actionRef<{ card: string; answers?: Answer[]; note?: string; abstain?: true }, { sent: boolean }>('circle', 'answer')
/** A person only: ends a card before its rule, with the answers so far (`send`) or with no decision (`withdraw`). */
const ReleaseAction = actionRef<{ card: string; how: Release }, { sent: boolean }>('circle', 'release')
/** A person only: the standing agents of this project whose cards go to the circle with no press. */
const HubAction = actionRef<{ agents: string[]; perDay?: number; dueHours?: number; decider?: string }, View>('circle', 'hub')
/** A person only, on the hub machine: makes this project's hub key; an owner pastes its code. */
const HubKeyAction = actionRef<{ code?: string }, { code: string; words: string }>('circle', 'hubKey')
/** A person only, an owner: adds a hub machine's key. */
const AddHubAction = actionRef<{ code: string }, View>('circle', 'addHub')
/** A person only, an owner: makes a member an owner or a member only; with two owners it waits for a co-sign. */
const OwnerAction = actionRef<{ name: string; owner: boolean }, View & { waits?: true }>('circle', 'owner')
/** A person only, an owner: co-signs another owner's change. */
const CosignAction = actionRef<{ version: number }, View>('circle', 'cosign')
/** A person only: moves this project's hub to this machine. */
const TakeoverAction = actionRef<object, View>('circle', 'takeover')
/** A person only: starts a circle he creates. */
const CreateAction = actionRef<{ relay: string; group: string; clientId: string }, View>('circle', 'create')
/** A person only: joins the circle an invite code names. */
const JoinAction = actionRef<{ code: string }, View>('circle', 'join')
/** A person only: this project uses a circle this machine is in already. */
const AttachAction = actionRef<{ group: string }, View>('circle', 'attach')
/** A person only: starts GitHub's device flow. */
const SigninAction = actionRef<null, View>('circle', 'signin')
/** A person only, the creator: lets a GitHub login sign in. */
const InviteAction = actionRef<{ login: string; role: Role }, Invited>('circle', 'invite')
type Invited = { invited: string; role: Role; expires: string; link: string }
/** A person only, an owner: adds a signed-in person with the key whose four words he compared. */
const ApproveAction = actionRef<{ name: string; sign: string; observer?: boolean }, View>('circle', 'approve')
const RemoveAction = actionRef<{ name: string }, View>('circle', 'remove')
/** A person only: the one-time move to device keys, a second device, or a recovery with the recovery code. */
const DeviceAction = actionRef<{ start?: true; code?: string; passkey?: Passkey; label?: string }, View & { code?: string }>('circle', 'device')
const RemoveDeviceAction = actionRef<{ device: string }, View>('circle', 'removeDevice')
/** A person only: signs in on a machine with no keys to recover with the recovery code. */
const RecoverAction = actionRef<{ code?: string }, View>('circle', 'recover')
/** A person only: a decision's owner, due date and status. */
const DecideAction = actionRef<{ ref: string; owner?: string; due?: string; status: Status; note?: string }, View>('circle', 'decide')
const ImportAction = actionRef<{ path?: string }, { imported: number; found: number }>('circle', 'importDecisions')
/** A person only: writes a decision into this project's repo through a branch and its lander. */
const WriteAction = actionRef<{ ref: string }, { conversation: number }>('circle', 'writeToRepo')
/** The team's audit trail, newest first. */
const ActivityAction = actionRef<null, ActivityRow[]>('circle', 'activity')
/** The team brief of this project's circle, or null before joining. */
const TeamAction = actionRef<null, Team | null>('circle', 'team')
type Preview = { share: ShareSwitches; body: StatusBody | null; last?: string; next?: string; live?: boolean }
/** This project's share switches (or `share` to try) and the exact status body they send. */
const PreviewAction = actionRef<{ share?: ShareSwitches } | null, Preview>('circle', 'statusPreview')
/** A person only: what this project's status shares; turning a part on asks the passkey. */
const ShareStatusAction = actionRef<{ share: ShareSwitches }, Preview>('circle', 'shareStatus')
/** A person sends a request with his passkey; an agent's call only keeps a draft for him. */
const AskAction = actionRef<{ to: string; kind: 'input' | 'work'; title: string; text: string; draft?: string }, { req?: string; sent?: boolean; draft?: string }>('circle', 'ask')
const DropDraftAction = actionRef<{ id: string }, View>('circle', 'dropDraft')
/** A person only: a question or its answer (`note`), Send back (`result`), `decline`, or the asker's `withdraw`. */
const ReplyAction = actionRef<{ req: string; kind: 'note' | 'result' | 'decline' | 'withdraw'; text: string }, { sent: boolean }>('circle', 'reply')
/** A person only: Give to my agent, with the scope he picked. */
const GiveAction = actionRef<{ req: string; scope: Scope }, { conversation: number }>('circle', 'give')
const SeenAction = actionRef<{ req: string }, View>('circle', 'seen')
const RoleAction = actionRef<{ name: string; observer: boolean }, View>('circle', 'role')
const PolicyPreviewAction = actionRef<{ policy: Policy } | null, PolicyPreview>('circle', 'policyPreview')
const SetPolicyAction = actionRef<{ policy: Policy }, View & { waits?: true }>('circle', 'setPolicy')
const CosignPolicyAction = actionRef<{ version: number }, View>('circle', 'cosignPolicy')
const TeamPromptAction = actionRef<null, { file: string; body: string; committed: boolean }>('circle', 'teamPrompt')
const ProposeTeamPromptAction = actionRef<{ body: string }, { conversation: number }>('circle', 'proposeTeamPrompt')

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/**
 * Runs a person-only action. When the server answers that it needs the passkey, asks it (PIN, fingerprint or phone)
 * for the challenge the server named, and runs the action again with the assertion. Every person-only button goes here.
 */
async function withPasskey<A, R>(ref: ActionRef<A, R>, args: A): Promise<R> {
  try {
    return await api.action(ref, args, { conversationId: ROOT })
  } catch (failure) {
    const text = errorMessage(failure)
    const at = text.indexOf(PASSKEY_NEED)
    if (at < 0) throw failure
    const need = JSON.parse(text.slice(at + PASSKEY_NEED.length)) as PasskeyNeed
    const here = need.ids.filter((p) => p.rp === location.hostname)
    if (!here.length) throw new Error(`Your passkey belongs to ${need.ids.map((p) => p.rp).join(', ')}. Open Ultimate there to confirm, or add this address as a device in Settings → Circle`)
    const got = (await navigator.credentials.get({ publicKey: { challenge: unb64url(need.challenge), rpId: location.hostname, allowCredentials: here.map((p) => ({ type: 'public-key', id: unb64url(p.id) })), userVerification: 'required', timeout: 120_000 } }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError') throw new Error('Your passkey did not confirm it (cancelled, or no fingerprint or PIN). Nothing changed: press the button again')
      throw error
    })) as PublicKeyCredential | null
    if (!got) throw new Error('The passkey was not used')
    const r = got.response as AuthenticatorAssertionResponse
    return api.action(ref, { ...args, passkey: { ticket: need.ticket, assertion: { id: got.id, ad: b64url(r.authenticatorData), cd: b64url(r.clientDataJSON), sig: b64url(r.signature) } } } as A, { conversationId: ROOT })
  }
}

/** Makes a passkey for this person on this host; the server keeps only its public key, in the device certificate. */
async function newPasskey(me: string): Promise<Passkey> {
  if (!window.PublicKeyCredential) throw new Error('This browser has no passkeys. Open Ultimate in Chrome, Safari or Firefox')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname)) throw new Error(`Passkeys need a name, not an IP address: open Ultimate at http://localhost:${location.port} or its https address`)
  const made = (await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: 'Ultimate circle' }, user: { id: new TextEncoder().encode(`circle:${me}`), name: me, displayName: `@${me} (circle)` }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }, { type: 'public-key', alg: -8 }], authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' }, timeout: 120_000 } })) as PublicKeyCredential | null
  if (!made) throw new Error('No passkey was made')
  const r = made.response as AuthenticatorAttestationResponse
  const key = r.getPublicKey()
  if (!key) throw new Error('This authenticator does not give its public key: use another one')
  return { id: made.id, key: b64url(key), alg: r.getPublicKeyAlgorithm(), rp: location.hostname }
}

const row = 'flex w-full items-start gap-2 border-t border-border/60 px-3 py-2 text-left font-mono text-[0.6875rem] font-normal whitespace-normal'
const cap = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** Amber lines about versions: a member who is behind, this machine, or who will not see what the person sends. */
function VersionLines(props: { lines: string[]; data: string }) {
  return <For each={props.lines}>{(l) => <p class="flex items-start gap-1.5 text-[0.75rem] text-amber-700 dark:text-amber-400" {...{ [`data-circle-${props.data}`]: true }}><CircleAlert class="mt-0.5 size-3.5 shrink-0" /> {l}</p>}</For>
}
/** The send warnings for `names` on a record of `kind`: only for a member whose circle is older than that kind. */
const warnings = (v: View | undefined, names: string[], kind: string, what: string) => names.flatMap((n) => sendWarning(n, v?.versions?.running[n], kind, what) ?? [])

function useView() {
  const changes = useEvents({ events: [CircleChanged], limit: 1 })
  return useAction(StateAction, null, { conversation: ROOT, on: () => changes()?.[0]?.id, every: 60_000, focus: true, onError: keepLast })
}

function Line(props: { icon: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={`${row} ${props.class ?? 'text-muted-foreground'}`} data-circle-line>
      <span class="flex h-4 shrink-0 items-center overflow-visible">{props.icon}</span>
      <span class="min-w-0 flex-1 leading-4">{props.children}</span>
    </div>
  )
}

const initials = (name: string) =>
  name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('')

/** A round GitHub photo, or the person's initials when there is none. */
function Avatar(props: { name: string; avatar?: string; size?: 'sm' | 'md'; dim?: boolean }) {
  return (
    <span
      class={`inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-brand/20 font-semibold text-brand ring-1 ring-background ${props.size === 'md' ? 'size-7 text-[0.6875rem]' : 'size-5 text-[0.5625rem]'} ${props.dim ? 'opacity-40 grayscale' : ''}`}
      data-avatar={props.name}
      title={props.name}
    >
      <Show when={props.avatar} fallback={initials(props.name)}>
        {(src) => <img alt="" class="size-full object-cover" src={src()} />}
      </Show>
    </span>
  )
}

/** Overlapping avatars of `names`; those in `done` in full colour, the rest dimmed. */
function Faces(props: { names: string[]; view: View | undefined; done?: string[] }) {
  const of = (name: string) => props.view?.members.find((m) => m.name === name)?.avatar
  return (
    <span class="inline-flex shrink-0 -space-x-1">
      <For each={props.names}>{(name) => <Avatar name={name} avatar={of(name)} dim={props.done ? !props.done.includes(name) : false} />}</For>
    </span>
  )
}

const others = (v: View | undefined) => (v?.members ?? []).map((m) => m.name).filter((n) => n !== v?.me && !v?.observers.includes(n))

/** Under each open card of an enabled project: "Ask the circle", the brief review, then who answered. */
function AskCircle(props: { message: Message }) {
  const view = useView()
  const [cards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const [step, setStep] = createSignal<'idle' | 'writing' | 'review' | 'sending'>('idle')
  const [brief, setBrief] = createSignal('')
  const [decider, setDecider] = createSignal('')
  const [due, setDue] = createSignal('0')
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
      const who = decider() || others(view.data())[0]!
      const tag = who === 'money' || who === 'contract' ? who : undefined
      await withPasskey(ShareAction, { messageId: props.message.id, picks, ...(note ? { note } : {}), brief: brief(), rule: 'all', ...(tag ? { tag } : { decider: who }), ...(Number(due()) ? { dueHours: Number(due()) } : {}) })
      await view.refetch()
      setStep('idle')
    }, 'review')
  const names = () => others(view.data()).map(cap).join(', ')
  return (
    <Show when={open() && view.data()?.stage === 'member' && view.data()?.enabled && (props.message.questions?.length ?? 0) > 0}>
      <Show when={shared()} fallback={
        <Show when={step() === 'review' || step() === 'sending'} fallback={
          <div class={`${row} items-center`} data-circle-ask>
            <Faces names={others(view.data())} view={view.data()} />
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
              <Faces names={others(view.data())} view={view.data()} />
              <span class="flex-1">Brief for {names()} · check it before it goes: it leaves this machine, encrypted</span>
              <button type="button" aria-label="Cancel" class="rounded p-1 hover:text-foreground max-md:p-2.5" onClick={() => setStep('idle')}>
                <X class="size-3.5" />
              </button>
            </div>
            <Textarea aria-label="Brief" class="min-h-32 font-mono text-[0.75rem] leading-relaxed" value={brief()} onValueChange={setBrief} />
            <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
              <span>Decides</span>
              <SegmentedControl<string> aria-label="Who decides" bind={[() => decider() || others(view.data())[0] || '', setDecider]} data-circle-decider>
                <For each={others(view.data())}>{(name) => <SegmentedControlItem value={name} class="max-md:h-9">{cap(name)}</SegmentedControlItem>}</For>
                <SegmentedControlItem value="money" class="max-md:h-9">all · money</SegmentedControlItem>
                <SegmentedControlItem value="contract" class="max-md:h-9">all · contract</SegmentedControlItem>
              </SegmentedControl>
              <span>· closes</span>
              <SegmentedControl<string> aria-label="Closes with the answers so far" bind={[due, setDue]}>
                <For each={[['0', 'never'], ['24', 'in 1 day'], ['72', 'in 3 days'], ['168', 'in 7 days']]}>{([h, label]) => <SegmentedControlItem value={h!} class="max-md:h-9">{label}</SegmentedControlItem>}</For>
              </SegmentedControl>
              <span class="flex-1" />
              <Button size="sm" class="h-7 px-2.5 text-[12px] max-md:h-11" disabled={step() === 'sending' || !brief().trim()} onClick={send} data-agent-confirm="Sends this card, your picks and the brief to every member of the circle">
                <Send class="size-3" /> {step() === 'sending' ? 'Sending…' : 'Send to the circle'}
              </Button>
            </div>
          </div>
        </Show>
      }>
        {(card) => <Status card={card()} rule={card().rule} view={view.data()} />}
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

function Status(props: { card: CardView; rule: Rule; view: View | undefined }) {
  const waiting = () => props.card.asked.filter((n) => !props.card.answers.some((a) => a.by === n))
  const avatar = (name: string) => props.view?.members.find((m) => m.name === name)?.avatar
  const decided = () => props.card.answers.filter((a) => !a.abstain)
  const out = () => props.card.answers.filter((a) => a.abstain)
  return (
    <>
      <Show when={props.card.body.auto}>{(auto) => <AgentStrip agent={auto().agent} project={props.card.body.project} from={props.card.from} by={props.view?.hubKeys.find((h) => h.name === props.card.from)?.by} own />}</Show>
      <Line icon={<Faces names={props.card.asked} view={props.view} done={decided().map((a) => a.by)} />}>
        With the circle · {props.card.body.decider || props.card.body.tag ? decidesText(props.card.body) : `continues when ${RULES[props.rule].toLowerCase()}`}
        <Show when={decided().length}> · answered: {decided().map((a) => cap(a.by)).join(', ')}</Show>
        <Show when={out().length}> · stepped out: {out().map((a) => cap(a.by)).join(', ')}</Show>
        <Show when={waiting().length}> · waiting for {waiting().map(cap).join(', ')}</Show>
        <Show when={props.card.body.due}>{(due) => <> · <Due at={due()} /></>}</Show>
      </Line>
      <Show when={props.card.release}>{(r) => <ReleasedLine how={r().how} by={r().by} />}</Show>
      <Show when={props.card.body.auto && props.card.asked.includes(props.view?.me ?? '')}>
        <Line icon={<Users class="size-3" />}>You answer it in your Inbox as one founder. Send here closes it now with the answers so far.</Line>
      </Show>
      <For each={props.card.answers.filter((a) => a.note)}>
        {(a) => <Line icon={<Avatar name={a.by} avatar={avatar(a.by)} />} class="text-foreground">{cap(a.by)}{a.abstain ? ' stepped out' : ''}: “{a.note}”</Line>}
      </For>
    </>
  )
}

/** Every agent-sent card says so, on every founder's screen. */
function AgentStrip(props: { agent: string; project: string; from: string; by?: string; own?: boolean }) {
  return (
    <div class="flex items-center gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-1.5 font-mono text-[0.6875rem] text-amber-700 first:border-t-0 dark:text-amber-400" data-circle-agent>
      <Bot class="size-3 shrink-0" />
      <span>Sent by @{props.agent} in {props.project} from {props.own ? 'this machine' : `the hub key ${props.from} that @${props.by} added`}. No person reviewed it.</span>
    </div>
  )
}

function Due(props: { at: string }) {
  const text = () => new Date(props.at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return <span data-circle-due>closes {text()} with the answers so far</span>
}

function ReleasedLine(props: { how: Release; by: string }) {
  return (
    <Line icon={props.how === 'send' ? <Send class="size-3" /> : <Undo2 class="size-3" />} class="text-foreground">
      {cap(props.by)} {props.how === 'send' ? 'sent it with the answers so far' : 'withdrew it: no decision'}
    </Line>
  )
}

/** Step out, Send now and Withdraw: the ways a founder gets a card unstuck. */
function Unstick(props: { card: View['incoming'][number]; me: string | undefined }) {
  const [error, setError] = createSignal<string>()
  const [note, setNote] = createSignal('')
  const [stepping, setStepping] = createSignal(false)
  const release = (how: Release) => call(() => withPasskey(ReleaseAction, { card: props.card.card, how }), setError)
  const stepOut = () => call(async () => {
    await withPasskey(AnswerAction, { card: props.card.card, abstain: true, ...(note().trim() ? { note: note().trim() } : {}) })
    setStepping(false)
  }, setError)
  const answered = () => props.card.answers.filter((a) => !a.abstain).length
  const out = () => props.card.answers.length - answered()
  const btn = 'h-7 px-2.5 text-[12px] max-md:h-11'
  const decider = () => props.card.body.decider
  return (
    <Show when={!decider() || decider() === props.me} fallback={<Line icon={<Users class="size-3" />}>@{decider()} closes this card with his answer. Your answer advises him.</Line>}>
    <div class="flex flex-col gap-2 border-t border-border/60 px-3 py-2" data-circle-unstick>
      <Show when={stepping()}>
        <Textarea aria-label="Why you step out" class="min-h-16 font-mono text-[0.75rem]" placeholder="Why you step out (the others and the asking agent read it)" value={note()} onValueChange={setNote} />
      </Show>
      <div class="flex flex-wrap items-center gap-2">
        <span class="flex-1 font-mono text-[0.6875rem] text-muted-foreground">Stuck? {answered()} of {props.card.asked.length} answered{out() ? ` · ${out()} stepped out` : ''}</span>
        <Show when={!props.card.mine}>
          <Button size="sm" variant="outline" class={btn} onClick={() => (stepping() ? stepOut() : setStepping(true))} data-agent-confirm="Counts you out of this card; the rule counts the others">
            <LogOut class="size-3" /> {stepping() ? 'Step out now' : 'Step out'}
          </Button>
        </Show>
        <Show when={props.card.mine}>
          <Button size="sm" variant="outline" class={btn} onClick={() => release('send')} data-agent-confirm="Closes this card for everyone with the answers so far">
            <Send class="size-3" /> Send now ({answered()} of {props.card.asked.length})
          </Button>
        </Show>
        <Button size="sm" variant="ghost" class={btn} onClick={() => release('withdraw')} data-agent-confirm="Withdraws this card for everyone: no decision">
          <Undo2 class="size-3" /> Withdraw
        </Button>
      </div>
      <Show when={error()}><p class="flex items-center gap-1.5 font-mono text-[0.6875rem] text-error"><CircleAlert class="size-3" /> {error()}</p></Show>
    </div>
    </Show>
  )
}

function Images(props: { card: CardView }) {
  return (
    <Show when={props.card.images}>
      <div class="flex flex-wrap gap-2 border-t border-border/60 px-3 py-2">
        <For each={Array.from({ length: props.card.images }, (_, i) => i)}>
          {(n) => {
            const image = useAction(ImageAction, () => ({ card: props.card.card, n }), { conversation: ROOT })
            return <Show when={image.data()}>{(img) => <ToolImage alt={`Shared image ${n + 1}`} image={img()} />}</Show>
          }}
        </For>
      </div>
    </Show>
  )
}

type OptionMark = { who: string; answers: Answer[]; avatar?: string }
/** The messages extension's option marks: a host whose answer card reads this point draws them; any other ignores them. */
const OptionMarks = definePoint<{ message: Message }, OptionMark[]>('messages.option-marks')

/** Everyone's picks on the options, shown to the asker at once and to a member only after he answered. */
function useMarks(input: () => { message: Message }): () => OptionMark[] {
  const view = useView()
  return () => {
    const v = view.data()
    const id = input().message.id
    if (!v) return []
    const sent = v.outgoing[String(id)]
    const face = (who: string) => {
      const avatar = v.members.find((m) => m.name === who)?.avatar
      return avatar ? { avatar } : {}
    }
    if (sent) return sent.answers.map((a) => ({ who: a.by, answers: a.answers, ...face(a.by) }))
    const got = v.incoming.find((c) => cardMessageId(c.card) === id)
    if (!got?.mine) return []
    return [{ who: got.from, answers: got.body.picks, ...face(got.from) }, ...got.answers.filter((a) => a.by !== v.me).map((a) => ({ who: a.by, answers: a.answers, ...face(a.by) }))]
  }
}

/** A member's side: the brief, the card and the real answer card, answering to the relay. */
function Pane(props: { card: View['incoming'][number]; view: View | undefined }) {
  const id = () => cardMessageId(props.card.card)
  const message = (): Message => ({ id: id(), from: 'user', to: 'user', text: props.card.body.text, at: Date.parse(props.card.at), reply: true, state: 'delivered', questions: props.card.body.questions })
  const [, setCards] = useUiState<Record<string, CardState>>(CARDS_KEY, {})
  const answer = async (reply: { answers?: Answer[]; note?: string }) => {
    await withPasskey(AnswerAction, { card: props.card.card, ...reply })
    writingAs('app', () => setCards((old) => {
      const { [cardKey(id())]: _, ...rest } = old
      return rest
    }))
  }
  const others = () => props.card.asked.filter((n) => n !== props.card.mine?.by)
  return (
    <div class="flex min-w-0 flex-col gap-3" data-circle-pane={props.card.card}>
      <p class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <Avatar name={props.card.from} avatar={props.view?.members.find((m) => m.name === props.card.from)?.avatar} size="md" />
        <span>{props.card.body.auto ? `@${props.card.body.auto.agent}` : cap(props.card.from)} asks the circle · {props.card.body.project} · {props.card.body.branch} </span>
      </p>
      <p class={`rounded-md border px-3 py-2 font-mono text-[0.75rem] ${props.card.body.decider === props.view?.me ? 'border-brand/40 bg-brand/10 text-foreground' : 'border-border/60 text-muted-foreground'}`} data-circle-decides>
        <span>{props.card.body.decider === props.view?.me ? 'You decide this card. The others advise.' : props.view?.observers.includes(props.view.me ?? '') ? `${props.card.body.decider ? `@${props.card.body.decider} decides this card.` : decidesText(props.card.body)} You observe.` : props.card.body.decider ? `@${props.card.body.decider} decides this card. You advise: your answer reaches the asker.` : decidesText(props.card.body)}<Show when={props.card.body.due}>{(due) => <> · <Due at={due()} /></>}</Show></span>
      </p>
      <Show when={props.card.body.auto}>{(auto) => <div class="overflow-hidden rounded-lg border border-amber-500/30"><AgentStrip agent={auto().agent} project={props.card.body.project} from={props.card.from} by={props.view?.hubKeys.find((h) => h.name === props.card.from)?.by} own={props.view?.hubOwner?.here && props.view.hubOwner.name === props.card.from} /></div>}</Show>
      <Show when={!props.card.body.auto}>
        <div class="overflow-hidden rounded-lg border border-brand/30 bg-brand/5" data-circle-brief>
          <p class="px-3 pt-2.5 font-mono text-[0.6875rem] text-brand">Brief from {cap(props.card.from)}’s branch</p>
          <div class="px-3 pb-3 text-[0.8125rem] leading-relaxed"><Markdown text={props.card.body.brief} /></div>
        </div>
      </Show>
      <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
        <Body text={props.card.body.text} />
        <Images card={props.card} />
        <Show when={props.card.body.dropped?.length}>
          <Line icon={<CircleAlert class="size-3" />}>Not shared: {props.card.body.dropped!.join(', ')}</Line>
        </Show>
        <Show when={props.card.mine} fallback={
          <Line icon={<Clock class="size-3" />}>{props.view?.observers.includes(props.view.me ?? '') ? `${props.card.answers.length} of ${props.card.asked.length} answered` : 'The others’ picks show after you answer'}</Line>
        }>
          {(mine) => (
            <Line icon={<Users class="size-3 text-emerald-600 dark:text-emerald-400" />} class="text-foreground">
              {mine().abstain ? 'You stepped out' : <>You answered {shortPicks(props.card.body.questions, mine().answers)} · picks are marked on the options</>}
              <Show when={props.card.body.note}> · {cap(props.card.from)}: “{props.card.body.note}”</Show>
              <For each={props.card.answers.filter((a) => a.by !== mine().by && a.note)}>{(a) => <> · {cap(a.by)}: “{a.note}”</>}</For>
              <Show when={others().filter((n) => !props.card.answers.some((a) => a.by === n)).length}>
                {' · waiting for '}{others().filter((n) => !props.card.answers.some((a) => a.by === n)).map(cap).join(', ')}
              </Show>
            </Line>
          )}
        </Show>
        <Show when={props.view?.observers.includes(props.view.me ?? '')} fallback={
          <>
            <Show when={!props.card.mine}>
              <MessageQuestions message={message()} answerWith={answer} sendLabel={`Send to the circle`} />
            </Show>
            <Unstick card={props.card} me={props.view?.me} />
          </>
        }>
          <Line icon={<Users class="size-3" />}>You observe this team: you read this card and cannot answer it.</Line>
        </Show>
      </div>
    </div>
  )
}

function useInboxItems() {
  const view = useView()
  const open = createMemo(() => (view.data()?.incoming ?? []).map((c) => c.card))
  const items = mapArray(open, (key) => {
    const card = createMemo(() => view.data()?.incoming.find((c) => c.card === key))
    const pane = <Show when={card()}>{(c) => <Pane card={c()} view={view.data()} />}</Show>
    return () => {
      const c = card()
      if (!c) return undefined
      return {
        key: `circle:${c.card}`,
        at: Date.parse(c.at),
        conversation: undefined as ConversationId | undefined,
        tag: c.body.auto ? 'circle · agent' : 'circle',
        title: `${c.mine ? (c.mine.abstain ? 'Stepped out · ' : 'Answered · ') : ''}${c.body.auto ? `@${c.body.auto.agent}` : cap(c.from)} asks the circle: ${c.body.questions[0]?.text ?? c.body.text.split('\n')[0] ?? ''}`,
        person: { name: c.from, ...(view.data()?.members.find((m) => m.name === c.from)?.avatar ? { avatar: view.data()!.members.find((m) => m.name === c.from)!.avatar } : {}) },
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

const field = 'h-9 font-mono text-[0.75rem] max-md:h-11'

function call<T>(work: () => Promise<T>, setError: (e: string | undefined) => void) {
  setError(undefined)
  return work().catch((failure: unknown) => setError(errorMessage(failure)))
}

/** The invite an invite link carried (`?circle-invite=`), until Settings → Circle fills it in. */
let opened: string | undefined
/** An invite link opens Settings → Circle with its code filled in, on any page of Ultimate. */
function InviteLink() {
  onSettled(() => {
    const url = new URL(location.href)
    if (url.searchParams.has('circle-team')) {
      const which = url.searchParams.get('circle-team')
      url.searchParams.delete('circle-team')
      history.replaceState(history.state, '', url)
      return writingAs('app', () => openSettings(which === 'decisions' ? 'circle-decisions' : 'circle-team'))
    }
    opened = url.searchParams.get('circle-invite') ?? undefined
    if (!opened) return
    url.searchParams.delete('circle-invite')
    history.replaceState(history.state, '', url)
    openSettings('circle')
  })
  return null
}

/** Settings → Circle: join with an invite code and GitHub, or start a circle; then invite, approve and see members. */
function CircleSettings() {
  const view = useView()
  const [error, setError] = createSignal<string>()
  const [code, setCode] = createSignal('')
  const [relay, setRelay] = createSignal('')
  const [group, setGroup] = createSignal('founders')
  const [clientId, setClientId] = createSignal('')
  const [notice, setNotice] = createSignal<string>()
  const [hubMade, setHubMade] = createSignal<{ code: string; words: string }>()
  const act = <T,>(work: () => Promise<T>) => call(async () => { await work(); await view.refetch() }, setError)
  const v = () => view.data()
  const owner = () => !!v()?.me && !!v()?.owners.includes(v()!.me!)
  onSettled(() => {
    if (opened) setCode(opened)
    opened = undefined
  })
  return (
    <div class="flex max-w-xl flex-col gap-4 text-[0.8125rem]" data-circle-settings>
      <For each={v()?.setup ?? []}>{(line) => <p class="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-amber-700 dark:text-amber-400" data-circle-setup><CircleAlert class="mt-0.5 size-3.5 shrink-0" /> {line}</p>}</For>
      <Show when={v()?.stage === 'none'}>
        <Show when={v()?.others?.length}>
          <div class="flex flex-col gap-2" data-circle-attach>
            <p class="font-medium">Use a circle you are in</p>
            <p class="text-muted-foreground">{v()?.project} is in no circle yet. Its cards go only to the circle you pick.</p>
            <div class="flex flex-wrap gap-2">
              <For each={v()?.others ?? []}>
                {(group) => (
                  <Button variant="outline" class="max-md:h-11" onClick={() => act(() => api.action(AttachAction, { group }, { conversationId: ROOT }))} data-agent-confirm={`Sends this project's circle cards to ${group}`}>
                    <Users class="size-3.5" /> {group}
                  </Button>
                )}
              </For>
            </div>
          </div>
        </Show>
        <div class="flex flex-col gap-2" data-circle-join>
          <p class="font-medium">Join a circle</p>
          <p class="text-muted-foreground">Paste the invite link a co-founder sent you, and press Join. GitHub confirms who you are next.</p>
          <div class="flex gap-2">
            <Input aria-label="Invite link" class={field} placeholder="Invite link or code" value={code()} onValueChange={setCode} />
            <Button class="max-md:h-11" disabled={!code().trim()} onClick={() => act(async () => { await api.action(JoinAction, { code: code() }, { conversationId: ROOT }); await api.action(SigninAction, null, { conversationId: ROOT }) })} data-agent-confirm="Joins the circle the invite code names and starts the GitHub sign-in">
              Join
            </Button>
          </div>
          <Show when={readInvite(code())}>{(i) => <p class="font-mono text-[0.6875rem] text-muted-foreground" data-circle-join-summary>@{i().creator} invites {i().login ? `@${i().login}` : 'you'} to {i().group}{i().role ? ` as ${i().role === 'observer' ? 'an observer, who only reads' : 'a member'}` : ''}{i().expires ? ` · ends ${day(i().expires!)}` : ''}</p>}</Show>
          <button type="button" class="self-start text-[0.75rem] text-muted-foreground underline underline-offset-2 disabled:opacity-50" disabled={!code().trim()} onClick={() => act(() => api.action(RecoverAction, { code: code() }, { conversationId: ROOT }))} data-agent-confirm="Signs in to recover your membership with your recovery code">
            I am a member and have my recovery code (a new device, or a lost one)
          </button>
          <Show when={hubMade()} fallback={
            <button type="button" class="self-start text-[0.75rem] text-muted-foreground underline underline-offset-2 disabled:opacity-50" disabled={!code().trim()} onClick={() => act(async () => setHubMade(await api.action(HubKeyAction, { code: code() }, { conversationId: ROOT })))} data-agent-confirm="Sets this machine up as a hub with only its own hub key">
              Nobody works on this machine: set it up as a hub instead
            </button>
          }>
            {(m) => (
              <div class="flex flex-col gap-1.5 rounded-md border border-brand/30 bg-brand/5 p-3" data-circle-hub-made>
                <p>Send an owner this code. He adds it when you read him: <span class="font-mono">{m().words}</span></p>
                <InviteCode code={m().code} />
              </div>
            )}
          </Show>
        </div>
        <details class="rounded-md border border-border/60 px-3 py-2">
          <summary class="cursor-pointer text-muted-foreground">Start a new circle instead</summary>
          <div class="mt-2 flex flex-col gap-2">
            <Input aria-label="Relay URL" class={field} placeholder="https://circle-relay.<account>.workers.dev" value={relay()} onValueChange={setRelay} />
            <Input aria-label="Group name" class={field} placeholder="founders" value={group()} onValueChange={setGroup} />
            <Input aria-label="GitHub OAuth App client id" class={field} placeholder="GitHub OAuth App client id (device flow on)" value={clientId()} onValueChange={setClientId} />
            <Button class="self-start max-md:h-11" onClick={() => act(() => api.action(CreateAction, { relay: relay(), group: group(), clientId: clientId() }, { conversationId: ROOT }))} data-agent-confirm="Starts a new circle that you create">
              Start the circle
            </Button>
          </div>
        </details>
      </Show>
      <Show when={v()?.stage === 'signin'}>
        <div class="flex flex-col gap-2" data-circle-signin>
          <p class="font-medium">{v()?.recover ? 'Recover your membership in' : 'Sign in to'} {v()?.group}</p>
          <Show when={v()?.device} fallback={
            <>
              <p class="text-muted-foreground">GitHub tells the circle who you are. Your Ultimate makes your keys; nothing else leaves this machine.</p>
              <div class="flex flex-wrap items-center gap-3">
                <Button class="max-md:h-11" onClick={() => act(() => api.action(SigninAction, null, { conversationId: ROOT }))} data-agent-confirm="Signs you in to the circle with GitHub">
                  <LogIn class="size-4" /> Sign in with GitHub
                </Button>
                <Show when={v()?.me && !v()?.recover}>
                  <button type="button" class="text-[0.75rem] text-muted-foreground underline underline-offset-2" onClick={() => act(() => api.action(RecoverAction, {}, { conversationId: ROOT }))} data-agent-confirm="Recovers your membership with your recovery code">
                    I lost my keys and have my recovery code
                  </button>
                </Show>
              </div>
            </>
          }>
            {(device) => (
              <div class="flex flex-col gap-2 rounded-md border border-brand/30 bg-brand/5 p-3" data-circle-device>
                <p>Open <a class="underline underline-offset-2" href={device().url.startsWith('https://github.com/') || device().url.startsWith('http://127.0.0.1') ? device().url : undefined} target="_blank" rel="noreferrer">{device().url.replace(/^https?:\/\//, '')}</a> and enter this code:</p>
                <div class="font-mono text-xl tracking-widest"><CopyValue field="GitHub code" value={device().code} /></div>
                <p class="flex items-center gap-1.5 text-muted-foreground"><Clock class="size-3.5" /> Waiting for GitHub…</p>
              </div>
            )}
          </Show>
        </div>
      </Show>
      <Show when={v()?.stage === 'waiting'}>
        <div class="flex items-center gap-3 rounded-md border border-border/60 p-3" data-circle-waiting>
          <Avatar name={v()!.me!} size="md" />
          <div>
            <p>Signed in as <span class="font-medium">@{v()!.me}</span>. An owner approves you next. Read him these four words:</p>
            <p class="font-mono text-base tracking-wide" data-circle-words>{v()!.words}</p>
          </div>
        </div>
      </Show>
      <Show when={v()?.stage === 'member' && v()?.keyStep}>
        <KeySetup view={v()!} act={act} />
      </Show>
      <Show when={v()?.stage === 'member' && !v()?.keyStep && v()?.devices.some((d) => d.here && !d.hosts.includes(location.hostname))}>
        <KeySetup view={v()!} act={act} browser />
      </Show>
      <Show when={(v()?.stage === 'member' && v()?.members.length) || (v()?.stage === 'waiting' && v()?.me === v()?.creator)}>
        <div class="flex flex-col gap-1" data-circle-members>
          <p class="font-medium">{v()?.group} · {v()?.members.length} {v()?.members.length === 1 ? 'member' : 'members'} {v()?.online ? '· live' : '· offline'}</p>
          <p class="font-mono text-[0.6875rem] text-muted-foreground">Cards from {v()?.projects?.join(', ')}</p>
          <p class="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-muted-foreground" data-circle-owners-rule>
            {v()!.owners.length === 1
              ? `@${v()!.owners[0]} is the only owner and signs every change alone. Add a second owner, so a lost key never locks the team.`
              : v()!.owners.length === 2
                ? 'One owner adds or removes members. Owner changes need both owners. A lost key is replaced with its recovery code.'
                : 'One owner adds or removes members. Owner changes need two owners.'}
          </p>
          <VersionLines lines={v()?.versions?.own ?? []} data="own-version" />
          <For each={v()?.members ?? []}>
            {(m: Person) => (
              <div class="flex flex-wrap items-center gap-2.5 py-1" data-circle-member={m.name}>
                <Avatar name={m.name} avatar={m.avatar} size="md" />
                <span class="min-w-0 flex-1">@{m.name}<Show when={v()?.observers.includes(m.name)}><span class="ml-1.5 inline-flex items-center gap-1 rounded-full bg-muted px-1.5 text-[0.6875rem] text-muted-foreground" data-circle-observer-badge>observer · reads only</span></Show><Show when={v()?.owners.includes(m.name)}><span class="ml-1.5 inline-flex items-center gap-1 rounded-full bg-brand/15 px-1.5 text-[0.6875rem] text-brand"><Crown class="size-3" /> owner</span></Show>{m.name === v()?.me ? ' · you' : ''}</span>
                <Show when={owner()}>
                  <Show when={v()?.owners.includes(m.name)} fallback={
                    <>
                      <Button size="sm" variant="ghost" class="h-7 px-2.5 text-[12px] font-normal max-md:h-11" onClick={() => act(() => withPasskey(RoleAction, { name: m.name, observer: !v()?.observers.includes(m.name) }))} data-circle-role={m.name} data-agent-confirm={`Makes @${m.name} ${v()?.observers.includes(m.name) ? 'a member' : 'an observer, who only reads'}`}>
                        {v()?.observers.includes(m.name) ? 'Make member' : 'Make observer'}
                      </Button>
                      <Button size="sm" variant="outline" class="h-7 px-2.5 text-[12px] font-normal max-md:h-11" onClick={() => act(async () => setNotice((await withPasskey(OwnerAction, { name: m.name, owner: true })).waits ? `Making @${m.name} an owner waits for a second owner to co-sign` : undefined))} data-agent-confirm={`Makes @${m.name} an owner of the team`}>
                        <Crown class="size-3.5" /> Make owner
                      </Button>
                      <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => act(() => withPasskey(RemoveAction, { name: m.name }))} data-agent-confirm={`Removes @${m.name} from the circle and revokes his relay token`}>
                        <X class="size-3.5" /> Remove
                      </Button>
                    </>
                  }>
                    <Show when={v()!.owners.length > 1}>
                      <Button size="sm" variant="outline" class="h-7 px-2.5 text-[12px] font-normal max-md:h-11" onClick={() => act(async () => setNotice((await withPasskey(OwnerAction, { name: m.name, owner: false })).waits ? `Removing @${m.name} as owner waits for a second owner to co-sign` : undefined))} data-agent-confirm={`Removes @${m.name} as owner; he stays a member`}>
                        Remove as owner
                      </Button>
                    </Show>
                  </Show>
                </Show>
              </div>
            )}
          </For>
          <VersionLines lines={(v()?.versions?.behind ?? []).map((b) => b.line)} data="behind" />
          <Show when={notice()}><p class="flex items-center gap-1.5 text-amber-600"><Clock class="size-3.5" /> {notice()}</p></Show>
        </div>
      </Show>
      <Show when={owner() && v()?.cosign.length}>
        <div class="flex flex-col gap-1" data-circle-cosign>
          <p class="font-medium">Waiting for your co-sign</p>
          <For each={v()?.cosign ?? []}>
            {(c) => (
              <div class="flex items-center gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
                <Crown class="size-4 shrink-0 text-amber-600" />
                <span class="flex-1">@{c.by} asks to {c.change}.</span>
                <Button size="sm" class="max-md:h-11" onClick={() => act(() => withPasskey(CosignAction, { version: c.version }))} data-agent-confirm={`Co-signs @${c.by}'s change: ${c.change}`}>
                  <Check class="size-3.5" /> Co-sign
                </Button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={v()?.stage === 'member' && v()?.enabled}>
        <HubSettings view={v()!} save={(hub) => act(() => withPasskey(HubAction, hub))} takeover={() => act(() => withPasskey(TakeoverAction, {}))} />
      </Show>
      <Show when={v()?.requests.length}>
        <div class="flex flex-col gap-1" data-circle-requests>
          <p class="font-medium">Waiting for your approval</p>
          <For each={v()?.requests ?? []}>
            {(r) => (
              <div class="flex flex-wrap items-center gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
                <Avatar name={r.name} avatar={r.avatar} size="md" />
                <span class="min-w-48 flex-1">@{r.github.login}<Show when={r.newKey}><span class="text-amber-600"> · asks for a new key</span></Show><Show when={r.invited}><span class="text-muted-foreground"> · invited as {r.invited}</span></Show><span class="block text-muted-foreground">Approve only when @{r.github.login} reads you these four words:</span><span class="block font-mono text-base tracking-wide" data-circle-words>{r.words}</span></span>
                <Button size="sm" variant={r.invited === 'observer' ? 'outline' : 'default'} class="max-md:h-11" onClick={() => act(() => withPasskey(ApproveAction, { name: r.name, sign: r.sign }))} data-agent-confirm={`Adds @${r.github.login} to the circle's member list`}>
                  <Check class="size-3.5" /> {r.invited === 'observer' ? 'As member' : 'Approve'}
                </Button>
                <Button size="sm" variant={r.invited === 'observer' ? 'default' : 'outline'} class="max-md:h-11" onClick={() => act(() => withPasskey(ApproveAction, { name: r.name, sign: r.sign, observer: true }))} data-circle-approve-observer data-agent-confirm={`Adds @${r.github.login} as an observer, who only reads`}>
                  <Show when={r.invited === 'observer'}><Check class="size-3.5" /> Approve as observer</Show><Show when={r.invited !== 'observer'}>As observer</Show>
                </Button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={v()?.stage === 'member' && owner()}>
        <InviteCard view={v()!} act={act} />
      </Show>
      <Show when={v()?.stage === 'member' && v()?.devices.length}>
        <Devices view={v()!} act={act} />
      </Show>
      <Show when={v()?.stage === 'member' && v()?.members.length}>
        <HubKeys view={v()!} owner={owner()} act={act} />
      </Show>
      <Show when={error()}><p class="flex items-center gap-1.5 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </div>
  )
}

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
/** What an invite code says, for the joiner to read before he presses Join; the server checks the code itself. */
function readInvite(code: string): { creator: string; group: string; login?: string; role?: Role; expires?: string } | undefined {
  if (code.length > 4096) return undefined
  try {
    const v = JSON.parse(atob(code.trim().replace(/^.*#/, '').replace(/-/g, '+').replace(/_/g, '/'))) as { [k: string]: unknown }
    const str = (x: unknown) => (typeof x === 'string' && x.length <= 80 ? x : undefined)
    const role = v.role === 'member' || v.role === 'observer' ? v.role : undefined
    return str(v.creator) && str(v.group) ? { creator: str(v.creator)!, group: str(v.group)!, ...(str(v.login) ? { login: str(v.login) } : {}), ...(role ? { role } : {}), ...(str(v.expires) && Number.isFinite(Date.parse(str(v.expires)!)) ? { expires: str(v.expires) } : {}) } : undefined
  } catch {
    return undefined
  }
}

/** The one-screen invite: who, which role, which scope, until when, and what they will see; one passkey press sends it. */
function InviteCard(props: { view: View; act: (work: () => Promise<unknown>) => Promise<unknown> }) {
  const [login, setLogin] = createSignal('')
  const [role, setRole] = createSignal<Role>('member')
  const [sent, setSent] = createSignal<Invited>()
  const who = () => login().trim().replace(/^@/, '').toLowerCase()
  const row = 'flex items-start gap-3 border-t border-border/60 px-3 py-2.5 max-md:flex-col max-md:gap-1'
  const label = 'w-24 shrink-0 text-muted-foreground'
  return (
    <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-invite>
      <p class="px-3 py-2.5 font-medium">Invite a co-founder</p>
      <Show when={sent()} fallback={
        <>
          <label class={row}>
            <span class={label}>GitHub login</span>
            <Input aria-label="GitHub login" class={field} placeholder="their GitHub login" value={login()} onValueChange={setLogin} />
          </label>
          <div class={row}>
            <span class={label}>Role</span>
            <SegmentedControl<Role> aria-label="Role" bind={[role, setRole]} data-circle-invite-role>
              <SegmentedControlItem value="member" class="max-md:h-9">Member</SegmentedControlItem>
              <SegmentedControlItem value="observer" class="max-md:h-9">Observer</SegmentedControlItem>
            </SegmentedControl>
          </div>
          <div class={row}>
            <span class={label}>Scope</span>
            <span>{props.view.group} · cards from {props.view.projects?.join(', ')}</span>
          </div>
          <div class={row}>
            <span class={label}>Expires</span>
            <span>In 7 days. The link works once, only for {who() ? `@${who()}` : 'this login'}'s GitHub.</span>
          </div>
          <div class="border-t border-border/60 bg-muted/30 px-3 py-2.5" data-circle-invite-sees>
            <p class="mb-1.5 font-mono text-[0.6875rem] text-muted-foreground uppercase">What they will see</p>
            <ul class="flex flex-col gap-0.5">
              <For each={props.view.sees?.[role()] ?? []}>{(line) => <li>{line}</li>}</For>
            </ul>
          </div>
          <div class="flex flex-wrap items-center gap-3 border-t border-border/60 px-3 py-2.5">
            <Button class="max-md:h-11" disabled={!who()} onClick={() => props.act(async () => setSent(await withPasskey(InviteAction, { login: who(), role: role() })))} data-agent-confirm="Makes a single-use invite link for this GitHub login">
              <Fingerprint class="size-4" /> Send invite
            </Button>
            <span class="font-mono text-[0.6875rem] text-muted-foreground">Then they sign in with GitHub, read you four words, and you approve.</span>
          </div>
        </>
      }>
        {(i) => (
          <div class="flex flex-col gap-2 border-t border-border/60 px-3 py-2.5" data-circle-invite-sent>
            <p data-circle-invite-note>A link for @{i().invited} only, as {i().role === 'observer' ? 'an observer' : 'a member'}. It works once and ends {day(i().expires)}. Send it to them.</p>
            <InviteCode code={i().link} />
            <button type="button" class="self-start text-[0.75rem] text-muted-foreground underline underline-offset-2" onClick={() => { setSent(undefined); setLogin('') }}>Invite someone else</button>
          </div>
        )}
      </Show>
      <For each={props.view.invites ?? []}>
        {(i) => <p class="border-t border-border/60 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground" data-circle-invite-open={i.login}>Invited @{i.login} as {i.role} · ends {day(i.expires)} · not joined yet</p>}
      </For>
    </section>
  )
}

/** This project as a company hub: which standing agents may send cards with no press, how many a day, and when they close. */
function HubSettings(props: { view: View; save: (hub: Hub) => Promise<unknown>; takeover: () => Promise<unknown> }) {
  const hub = () => props.view.hub
  const owner = () => props.view.hubOwner?.by
  const elsewhere = () => !!props.view.hubOwner && !props.view.hubOwner.here
  const [perDay, setPerDay] = createSignal(String(hub()?.perDay ?? 5))
  const [dueHours, setDueHours] = createSignal(String(hub()?.dueHours ?? 72))
  const toggle = (name: string, on: boolean) => {
    const agents = new Set(hub()?.agents ?? [])
    if (on) agents.add(name)
    else agents.delete(name)
    return props.save({ agents: [...agents], perDay: Number(perDay()), dueHours: Number(dueHours()) })
  }
  const limits = (decider = hub()?.decider) => props.save({ agents: hub()?.agents ?? [], perDay: Number(perDay()), dueHours: Number(dueHours()), ...(decider ? { decider } : {}) })
  return (
    <div class="flex flex-col gap-2" data-circle-hub>
      <p class="font-medium">Agents may ask the circle</p>
      <p class="text-muted-foreground">A card from a checked agent in {props.view.project} goes to every member with no press, you included. Each card says which agent sent it. Agents never answer, send or withdraw. One founder's machine runs the hub, so no card goes out twice.</p>
      <Show when={owner()}>
        <div class={`flex items-center gap-2.5 rounded-md border p-2 ${elsewhere() ? 'border-amber-500/30 bg-amber-500/5' : 'border-border/60'}`} data-circle-hub-owner>
          <Avatar name={owner()!} avatar={props.view.members.find((m) => m.name === owner())?.avatar} />
          <span class="flex-1">{elsewhere() ? `The hub runs on the machine whose key @${owner()} added. Its agents’ cards go out from there only.` : 'The hub runs on this machine, with its own hub key.'}<span class="block font-mono text-[0.6875rem] text-muted-foreground">since {new Date(props.view.hubOwner!.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span>
          <Show when={elsewhere()}>
            <Button size="sm" variant="outline" class="max-md:h-11" onClick={() => void props.takeover()} data-agent-confirm={`Moves the ${props.view.project} hub to this machine; @${owner()}'s agents stop sending cards`}>
              Take over
            </Button>
          </Show>
        </div>
      </Show>
      <Show when={!elsewhere()} fallback={<p class="font-mono text-[0.6875rem] text-muted-foreground">Take over to choose the agents here.</p>}>
      <Show when={props.view.standing.length} fallback={<p class="font-mono text-[0.6875rem] text-muted-foreground">This project has no standing agents yet.</p>}>
        <For each={props.view.standing}>
          {(name) => (
            <label class="flex items-center gap-2.5 py-0.5">
              <Checkbox aria-label={`@${name} may ask the circle`} checked={hub()?.agents.includes(name) ?? false} onCheckedChange={(on) => void toggle(name, on === true)} data-agent-confirm={`Lets @${name} send cards to the circle with no press`} />
              <span class="font-mono text-[0.75rem]">@{name}</span>
            </label>
          )}
        </For>
      </Show>
      <Show when={hub()?.agents.length}>
        <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span>At most</span>
          <Input aria-label="Agent cards a day" class="h-8 w-14 font-mono text-[0.75rem]" value={perDay()} onValueChange={setPerDay} onBlur={() => void limits()} />
          <span>cards a day · each closes after</span>
          <Input aria-label="Hours until an agent card closes" class="h-8 w-14 font-mono text-[0.75rem]" value={dueHours()} onValueChange={setDueHours} onBlur={() => void limits()} />
          <span>hours with the answers so far</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span>Decides each agent card</span>
          <SegmentedControl<string> aria-label="Who decides agent cards" bind={[() => hub()?.decider ?? props.view.owners[0] ?? '', (name: string) => void limits(name)]}>
            <For each={props.view.members.map((m) => m.name)}>{(name) => <SegmentedControlItem value={name} class="max-md:h-9">{cap(name)}</SegmentedControlItem>}</For>
          </SegmentedControl>
        </div>
      </Show>
      </Show>
    </div>
  )
}

/** Hub keys: a hub machine makes its own key, an owner adds it after comparing four words, any owner revokes it. */
function HubKeys(props: { view: View; owner: boolean; act: (work: () => Promise<unknown>) => Promise<unknown> }) {
  const [made, setMade] = createSignal<{ code: string; words: string }>()
  const [code, setCode] = createSignal('')
  return (
    <div class="flex flex-col gap-2" data-circle-hub-keys>
      <p class="font-medium">Hub keys</p>
      <p class="text-muted-foreground">A hub machine sends its agents’ cards with its own key, never a founder’s. Any owner can revoke it.</p>
      <For each={props.view.hubKeys}>
        {(h) => (
          <div class="flex flex-wrap items-center gap-2.5 py-1" data-circle-hub-key={h.name}>
            <KeyRound class="size-4 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 font-mono text-[0.75rem]">{h.name} · added by @{h.by}<span class="block text-muted-foreground">{h.words}</span></span>
            <Show when={props.owner}>
              <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => props.act(() => withPasskey(RemoveAction, { name: h.name }))} data-agent-confirm={`Revokes the hub key ${h.name}; its cards stop counting`}>
                <X class="size-3.5" /> Revoke
              </Button>
            </Show>
          </div>
        )}
      </For>
      <Show when={props.owner}>
        <div class="flex gap-2">
          <Input aria-label="Hub code" class={field} placeholder="Hub code from the hub machine" value={code()} onValueChange={setCode} />
          <Button variant="outline" class="max-md:h-11" disabled={!code().trim()} onClick={() => props.act(async () => { await withPasskey(AddHubAction, { code: code() }); setCode('') })} data-agent-confirm="Adds this hub machine's key to the team">
            Add hub key
          </Button>
        </div>
      </Show>
      <Show when={made()} fallback={
        <Button variant="ghost" class="self-start max-md:h-11" onClick={() => props.act(async () => setMade(await withPasskey(HubKeyAction, {})))} data-agent-confirm="Makes a hub key for this project on this machine">
          <KeyRound class="size-3.5" /> Make a hub key for {props.view.project} on this machine
        </Button>
      }>
        {(m) => (
          <div class="flex flex-col gap-1.5 rounded-md border border-brand/30 bg-brand/5 p-3" data-circle-hub-made>
            <p>Send an owner this code. He adds it when you read him: <span class="font-mono">{m().words}</span></p>
            <InviteCode code={m().code} />
          </div>
        )}
      </Show>
    </div>
  )
}

/**
 * The one-time step to device keys (or this machine's device after a recovery or on a second machine): write down the
 * 12-word recovery code, type it back, and make a passkey. Until then every person-only button would be refused.
 */
function KeySetup(props: { view: View; act: (work: () => Promise<unknown>) => Promise<unknown>; browser?: boolean }) {
  const [shown, setShown] = createSignal<string>()
  const [code, setCode] = createSignal('')
  const [label, setLabel] = createSignal(/Android/.test(navigator.userAgent) ? 'phone' : 'laptop')
  const first = () => props.view.keyStep === 'setup'
  onSettled(() => {
    if (first()) void api.action(DeviceAction, { start: true }, { conversationId: ROOT }).then((r) => setShown(r.code))
  })
  const finish = () => props.act(async () => withPasskey(DeviceAction, { code: code(), passkey: await newPasskey(props.view.me!), label: label() }))
  return (
    <div class="flex flex-col gap-2 rounded-md border border-brand/40 bg-brand/5 p-3" data-circle-keysetup>
      <p class="flex items-center gap-1.5 font-medium"><ShieldCheck class="size-4 text-brand" /> {first() ? 'Protect your circle key' : props.browser ? `Confirm circle buttons on ${location.hostname}` : 'Add this machine with your recovery code'}</p>
      <p class="text-muted-foreground">
        {first()
          ? 'From now on each answer, approval and removal needs your passkey (fingerprint, PIN or phone), so an agent on this machine cannot press them for you. Your key moves into a vault that only your recovery code opens.'
          : props.browser
            ? 'Your passkey belongs to another address of this Ultimate. Type your recovery code to add a passkey here too.'
            : 'Type your 12-word recovery code and make a passkey on this machine. Your other devices keep working.'}
      </p>
      <Show when={shown()}>
        {(c) => (
          <div class="flex flex-col gap-1.5" data-circle-recovery-code>
            <p class="font-medium">Your recovery code. Write it on paper and keep it offline:</p>
            <p class="rounded-md border border-border/60 bg-background px-3 py-2 font-mono text-base leading-relaxed tracking-wide select-all">{c()}</p>
            <p class="text-muted-foreground">It brings you back after you lose every device. Nobody else has it, and nobody can reset it.</p>
          </div>
        )}
      </Show>
      <Textarea aria-label="Recovery code" class="min-h-16 font-mono text-[0.8125rem]" placeholder={first() ? 'Type the 12 words again' : 'Your 12-word recovery code'} value={code()} onValueChange={setCode} />
      <div class="flex flex-wrap items-center gap-2">
        <Input aria-label="Device name" class={`${field} w-40`} placeholder="Device name" value={label()} onValueChange={setLabel} />
        <Button class="max-md:h-11" disabled={code().trim().split(/\s+/).length !== 12} onClick={finish} data-agent-confirm="Makes a passkey and moves your circle key into the vault">
          <Fingerprint class="size-4" /> Make a passkey
        </Button>
      </div>
    </div>
  )
}

/** This person's devices: each one signs with its own key; removing one stops only it. */
function Devices(props: { view: View; act: (work: () => Promise<unknown>) => Promise<unknown> }) {
  return (
    <div class="flex flex-col gap-1" data-circle-devices>
      <p class="font-medium">Your devices</p>
      <For each={props.view.devices}>
        {(d) => (
          <div class="flex flex-wrap items-center gap-2.5 py-1" data-circle-device={d.id}>
            <Fingerprint class="size-4 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1">{d.label}{d.here ? ' · this one' : ''}<span class="block font-mono text-[0.6875rem] text-muted-foreground">since {new Date(d.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></span>
            <Show when={!d.here}>
              <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => props.act(() => withPasskey(RemoveDeviceAction, { device: d.id }))} data-agent-confirm={`Removes your device ${d.label}; its key stops working`}>
                <X class="size-3.5" /> Remove
              </Button>
            </Show>
          </div>
        )}
      </For>
      <p class="font-mono text-[0.6875rem] text-muted-foreground">To add a device: open Ultimate there, paste the circle’s invite code, press “I am a member and have my recovery code”, sign in with GitHub and type the code.</p>
    </div>
  )
}

const STATUS: { [s in Status]: string } = { open: 'open', done: 'done', reversed: 'reversed' }

/** Settings → Decisions: every decided card and imported decision, searchable, with owner, due date and status. */
function Decisions() {
  const view = useView()
  const [query, setQuery] = createSignal('')
  const [error, setError] = createSignal<string>()
  const [note, setNote] = createSignal<string>()
  const [importPath, setImportPath] = createSignal('wiki/decisions')
  const act = (work: () => Promise<unknown>) => call(async () => { await work(); await view.refetch() }, setError)
  const shown = createMemo(() => {
    const q = query().trim().toLowerCase()
    return (view.data()?.decisions ?? []).filter((d) => !q || [d.question, d.decision, d.reason, d.owner, d.decider, d.asker, d.project, d.status, ...d.advisers.map((a) => `${a.by} ${a.said} ${a.note ?? ''}`)].join(' ').toLowerCase().includes(q))
  })
  return (
    <div class="flex max-w-xl flex-col gap-3 text-[0.8125rem]" data-circle-decisions>
      <div class="flex gap-2">
        <Input aria-label="Search decisions" class={field} placeholder="Search decisions" value={query()} onValueChange={setQuery} />
        <Button variant="outline" class="max-md:h-11" onClick={() => act(async () => { const r = await withPasskey(ImportAction, { path: importPath() }); setNote(`Imported ${r.imported} of ${r.found} waiting decisions from ${importPath()}`) })} data-agent-confirm="Imports this repo's waiting joint decisions into the circle's log">
          <Download class="size-3.5" /> Import
        </Button>
      </div>
      <details class="text-muted-foreground">
        <summary class="cursor-pointer text-[0.75rem]">Import from folder: {importPath()}</summary>
        <Input aria-label="Folder of decision pages" class={`${field} mt-1.5`} value={importPath()} onValueChange={setImportPath} />
      </details>
      <Show when={note()}><p class="text-muted-foreground" data-circle-import-note>{note()}</p></Show>
      <Show when={view.data()?.stage === 'member'} fallback={<p class="text-muted-foreground">Join a circle first: Settings → Circle.</p>}>
        <Show when={shown().length} fallback={<p class="text-muted-foreground">{query() ? 'No decision matches.' : 'No decisions yet. A card the circle decided shows here.'}</p>}>
          <For each={shown()}>{(d) => <DecisionRow d={d} view={view.data()!} act={act} />}</For>
        </Show>
      </Show>
      <Show when={error()}><p class="flex items-center gap-1.5 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </div>
  )
}

function DecisionRow(props: { d: DecisionView; view: View; act: (work: () => Promise<unknown>) => Promise<unknown> }) {
  const [open, setOpen] = createSignal(false)
  const [due, setDue] = createSignal(props.d.due ?? '')
  const [followUp, setFollowUp] = createSignal(props.d.note ?? '')
  const [wrote, setWrote] = createSignal<number>()
  const save = (change: { owner?: string; status?: Status }) =>
    props.act(() => withPasskey(DecideAction, { ref: props.d.ref, status: change.status ?? props.d.status, ...((change.owner ?? props.d.owner) ? { owner: change.owner ?? props.d.owner } : {}), ...(due() ? { due: due() } : {}), ...(followUp().trim() ? { note: followUp().trim() } : {}) }))
  const overdue = () => props.d.status === 'open' && !!props.d.due && props.d.due < new Date().toISOString().slice(0, 10)
  return (
    <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-decision={props.d.ref}>
      <button type="button" class="flex w-full items-start gap-2.5 px-3 py-2.5 text-left" onClick={() => setOpen(!open())}>
        <Avatar name={props.d.decider ?? props.d.asker} avatar={props.view.members.find((m) => m.name === (props.d.decider ?? props.d.asker))?.avatar} size="md" />
        <span class="min-w-0 flex-1">
          <span class="block font-medium">{props.d.question}</span>
          <span class="block text-foreground">{props.d.decision}</span>
          <span class="block font-mono text-[0.6875rem] text-muted-foreground">
            {props.d.source ? 'imported' : props.d.decider ? `@${props.d.decider} decided` : `@${props.d.asker} asked`} · {new Date(props.d.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{props.d.owner ? ` · owner @${props.d.owner}` : ''}<Show when={props.d.due}> · <span class={overdue() ? 'text-amber-600' : ''}>due {props.d.due}</span></Show>
          </span>
        </span>
        <span class={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[0.6875rem] ${props.d.status === 'done' ? 'bg-success/15 text-success' : props.d.status === 'reversed' ? 'bg-muted text-muted-foreground line-through' : 'bg-brand/15 text-brand'}`} data-circle-status>{STATUS[props.d.status]}</span>
      </button>
      <Show when={open()}>
        <Show when={props.d.reason}><Line icon={<Users class="size-3" />} class="text-foreground">Why: “{props.d.reason}”</Line></Show>
        <For each={props.d.advisers}>{(a) => <Line icon={<Avatar name={a.by} avatar={props.view.members.find((m) => m.name === a.by)?.avatar} />}>@{a.by} advised {a.said}{a.note ? ` · “${a.note}”` : ''}</Line>}</For>
        <Show when={props.d.source}>{(src) => <Line icon={<Download class="size-3" />}>From {src().path} · approved by {src().approved.map((n) => `@${n}`).join(', ') || 'nobody'} · waiting for {src().awaiting.map((n) => `@${n}`).join(', ')}</Line>}</Show>
        <div class="flex flex-col gap-2 border-t border-border/60 px-3 py-2">
          <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
            <span>Owner</span>
            <SegmentedControl<string> aria-label="Who carries it out" bind={[() => props.d.owner ?? '', (name: string) => void save({ owner: name })]}>
              <For each={props.view.members.map((m) => m.name)}>{(name) => <SegmentedControlItem value={name} class="max-md:h-9">{cap(name)}</SegmentedControlItem>}</For>
            </SegmentedControl>
            <span>due</span>
            <Input aria-label="Due date" type="date" class="h-8 w-36 font-mono text-[0.75rem] max-md:h-9" value={due()} onValueChange={setDue} onBlur={() => due() !== (props.d.due ?? '') && void save({})} />
          </div>
          <Textarea aria-label="Follow-up note" class="min-h-12 font-mono text-[0.75rem]" placeholder="What was done (a commit, a PR, a link)" value={followUp()} onValueChange={setFollowUp} />
          <div class="flex flex-wrap gap-2">
            <Show when={props.d.status !== 'done'}><Button size="sm" class="max-md:h-11" onClick={() => save({ status: 'done' })} data-agent-confirm="Marks this decision done"><Check class="size-3.5" /> Done</Button></Show>
            <Show when={props.d.status !== 'reversed'}><Button size="sm" variant="outline" class="max-md:h-11" onClick={() => save({ status: 'reversed' })} data-agent-confirm="Marks this decision reversed"><Undo2 class="size-3.5" /> Reversed</Button></Show>
            <Show when={props.d.status !== 'open'}><Button size="sm" variant="outline" class="max-md:h-11" onClick={() => save({ status: 'open' })} data-agent-confirm="Opens this decision again">Open again</Button></Show>
            <Button size="sm" variant="outline" class="max-md:h-11" onClick={() => props.act(async () => setWrote((await withPasskey(WriteAction, { ref: props.d.ref })).conversation))} data-agent-confirm={`Writes ${props.d.file} to the repo through a branch and the lander`}>
              <FileText class="size-3.5" /> Write to repo
            </Button>
          </div>
          <Show when={wrote()}>{(id) => <p class="font-mono text-[0.6875rem] text-muted-foreground" data-circle-wrote><a class="underline underline-offset-2" href={`/?conversation=${id()}`}>#{id()}</a> commits {props.d.file} on its own branch; the lander lands it.</p>}</Show>
        </div>
      </Show>
    </div>
  )
}

function InviteCode(props: { code: string }) {
  const { copied, copy } = useCopy()
  const share = () => navigator.share({ title: 'Circle invite', text: props.code }).catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
  })
  return (
    <>
      <p class="rounded-md border border-border/60 bg-muted/40 px-2 py-1.5 font-mono text-[0.6875rem] break-all select-all" data-circle-invite-code>{props.code}</p>
      <div class="flex gap-2">
        <Button variant="outline" class="max-md:h-11" onClick={() => copy(props.code)}>
          <Show when={copied()} fallback={<><Copy class="size-4" /> Copy</>}><Check class="size-4 text-success" /> Copied</Show>
        </Button>
        <Show when={'share' in navigator}>
          <Button variant="outline" class="max-md:h-11" onClick={share}><Share class="size-4" /> Share</Button>
        </Show>
      </div>
    </>
  )
}

const SWITCHES: { key: Exclude<keyof ShareSwitches, 'on'>; label: string; detail: string }[] = [
  { key: 'waits', label: 'What waits on me', detail: 'how many of my cards are open, and since when' },
  { key: 'landed', label: 'What landed', detail: 'how many branches landed, and when' },
  { key: 'decided', label: 'What I decided', detail: 'how many cards I answered, and when' },
  { key: 'titles', label: 'Titles', detail: 'the card and branch titles; they can name clients' },
  { key: 'goal', label: 'Goal line', detail: 'the first line of the open goal; it can name clients' },
]
const clock = (at: string) => new Date(Math.max(Date.parse(at), Date.now())).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const ago = (at: string) => {
  const h = Math.max(0, (Date.now() - Date.parse(at)) / 3_600_000)
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`
}

/** Settings → Team: what this project's status shares (switches and the exact preview), and the team brief. */
function TeamSettings() {
  const view = useView()
  const [error, setError] = createSignal<string>()
  const preview = useAction(PreviewAction, null, { conversation: ROOT, on: () => view.data()?.online, onError: keepLast })
  const [draft, setDraft] = createSignal<ShareSwitches>()
  const share = () => draft() ?? preview.data()?.share
  const tried = useAction(PreviewAction, () => (draft() ? { share: draft()! } : null), { conversation: ROOT, onError: keepLast })
  const shown = () => (draft() ? tried.data() : preview.data())
  const changed = () => !!draft() && JSON.stringify(draft()) !== JSON.stringify(preview.data()?.share)
  const set = (key: keyof ShareSwitches, on: boolean) => setDraft({ ...share()!, [key]: on })
  const save = () => call(async () => { await withPasskey(ShareStatusAction, { share: draft()! }); setDraft(undefined); await preview.refetch() }, setError)
  return (
    <div class="flex max-w-xl flex-col gap-4 text-[0.8125rem]" data-circle-team-settings>
      <Show when={view.data()?.stage === 'member'} fallback={<p class="text-muted-foreground">Join a circle first: Settings → Circle.</p>}>
        <Show when={view.data()!.observers.includes(view.data()!.me ?? '')}>
          <p class="flex items-start gap-1.5 rounded-md border border-border/60 bg-muted/30 p-2 text-muted-foreground" data-circle-observer-note><Users class="mt-0.5 size-3.5 shrink-0" /> You observe {view.data()!.group}. You read what the team seals for you. You cannot propose, answer, ask or share a status.</p>
        </Show>
        <PolicySettings view={view.data()!} />
        <TeamPrompt view={view.data()!} />
        <Show when={!view.data()!.observers.includes(view.data()!.me ?? '')}>
        <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-share>
          <label class="flex items-start gap-3 px-3 py-3">
            <span class="min-w-0 flex-1">
              <span class="block font-medium">Share {view.data()?.project}'s status with {view.data()?.group}</span>
              <span class="block text-muted-foreground">Off: the team sees nothing of this project. On: a sealed status, at most once an hour, only when it changed.</span>
            </span>
            <Switch aria-label="Share this project's status" checked={!!share()?.on} onCheckedChange={(on) => set('on', on)} data-circle-switch="on" />
          </label>
          <Show when={share()?.on}>
            <For each={SWITCHES}>
              {(s) => (
                <label class="flex items-start gap-3 border-t border-border/60 px-3 py-2.5 max-md:py-3">
                  <span class="min-w-0 flex-1">
                    <span class="block">{s.label}</span>
                    <span class="block text-[0.75rem] text-muted-foreground">{s.detail}</span>
                  </span>
                  <Switch aria-label={s.label} checked={!!share()?.[s.key]} onCheckedChange={(on) => set(s.key, on)} data-circle-switch={s.key} />
                </label>
              )}
            </For>
          </Show>
          <div class="border-t border-border/60 bg-muted/30 px-3 py-2.5" data-circle-preview>
            <p class="mb-1.5 font-mono text-[0.6875rem] text-muted-foreground uppercase">Exactly what the team gets{changed() ? ' after Save' : ''}</p>
            <Show when={shown()?.body} fallback={<p class="text-muted-foreground">Nothing. No status leaves this machine.</p>}>
              {(body) => <StatusLines body={body()} />}
            </Show>
            <Show when={!changed() && preview.data()?.last}>
              <p class="mt-1.5 font-mono text-[0.6875rem] text-muted-foreground">{preview.data()!.live ? `Last sent ${ago(preview.data()!.last!)} ago, sealed for every member. The next one goes out when this changes, after ${clock(preview.data()!.next!)}.` : `Withdrawn from the relay. The next status goes out after ${clock(preview.data()!.next!)}.`}</p>
            </Show>
          </div>
          <Show when={changed()}>
            <div class="flex gap-2 border-t border-border/60 px-3 py-2.5">
              <Button size="sm" class="max-md:h-11" onClick={save} data-agent-confirm="Changes what this project shares with the team">
                <ShieldCheck class="size-3.5" /> Save
              </Button>
              <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => setDraft(undefined)}>Cancel</Button>
            </div>
          </Show>
        </section>
        </Show>
        <Show when={error()}><p class="flex items-center gap-1.5 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
        <Requests />
        <TeamBrief />
        <Activity />
      </Show>
    </div>
  )
}

/** A status body as the team reads it: counts, times, and titles or the goal only where they are there. */
function StatusLines(props: { body: StatusBody }) {
  const part = (label: string, p?: StatusPart) => p && (
    <li>
      <span class="font-medium">{label}: {p.n}</span>
      <For each={p.items}>{(i) => <span class="block truncate pl-3 text-muted-foreground">{ago(i.at)} ago{i.title ? ` · ${i.title}` : ''}</span>}</For>
    </li>
  )
  return (
    <ul class="flex flex-col gap-1 font-mono text-[0.75rem]" data-circle-status-body>
      <li class="text-muted-foreground">project: {props.body.project}</li>
      {part('waits on me', props.body.waits)}
      {part('landed', props.body.landed)}
      {part('decided', props.body.decided)}
      <Show when={props.body.goal}><li><span class="font-medium">goal:</span> {props.body.goal}</li></Show>
    </ul>
  )
}

/** The team brief, as the hub shows it: waits on me, waits on others by person, landed, decided, quiet projects folded. */
function TeamBrief() {
  const changes = useEvents({ events: [CircleChanged], limit: 1 })
  const team = useAction(TeamAction, null, { conversation: ROOT, on: () => changes()?.[0]?.id, every: 120_000, focus: true, onError: keepLast })
  const avatar = (name: string) => team.data()?.people.find((p) => p.name === name)?.avatar
  const Row = (props: { row: TeamRow; who?: boolean }) => (
    <a class="flex items-start gap-2 border-t border-border/60 px-3 py-2 hover:bg-accent/30 max-md:py-2.5" href={props.row.open.path} data-circle-team-row={props.row.kind}>
      <Show when={props.who}><Avatar name={props.row.person} avatar={avatar(props.row.person)} /></Show>
      <span class="min-w-0 flex-1">
        <span class="block truncate">{props.row.title ?? `${props.row.n ?? 1} ${props.row.kind === 'waits' ? 'open' : props.row.kind}`}</span>
        <span class="block font-mono text-[0.6875rem] text-muted-foreground">{props.row.project} · {ago(props.row.at)}</span>
      </span>
    </a>
  )
  const Group = (props: { title: string; rows: TeamRow[]; who?: boolean; empty: string }) => (
    <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
      <h3 class="px-3 py-2 font-medium">{props.title} <span class="font-mono text-[0.6875rem] text-muted-foreground">{props.rows.length}</span></h3>
      <Show when={props.rows.length} fallback={<p class="border-t border-border/60 px-3 py-2 text-muted-foreground">{props.empty}</p>}>
        <For each={props.rows.slice(0, 8)}>{(r) => <Row row={r} who={props.who} />}</For>
      </Show>
    </section>
  )
  return (
    <Show when={team.data()}>
      {(t) => (
        <div class="flex flex-col gap-3" data-circle-team>
          <h2 class="font-medium">Team brief · {t().group}</h2>
          <VersionLines lines={(t().behind ?? []).map((b) => b.line)} data="behind" />
          <Group title="Waits on me" rows={t().waitsOnMe} who empty="Nothing waits on you." />
          <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
            <h3 class="px-3 py-2 font-medium">Waits on others</h3>
            <Show when={t().waitsOnOthers.length} fallback={<p class="border-t border-border/60 px-3 py-2 text-muted-foreground">Nothing waits on the others.</p>}>
              <For each={t().waitsOnOthers}>
                {(p) => (
                  <div data-circle-team-person={p.person}>
                    <p class="flex items-center gap-2 border-t border-border/60 px-3 py-1.5 font-mono text-[0.6875rem] text-muted-foreground"><Avatar name={p.person} avatar={avatar(p.person)} /> @{p.person} · oldest {ago(p.oldest)}</p>
                    <For each={p.rows}>{(r) => <Row row={r} />}</For>
                  </div>
                )}
              </For>
            </Show>
          </section>
          <Group title="Landed" rows={t().landed} who empty="Nothing landed this week." />
          <Group title="Decided" rows={t().decided} who empty="Nothing decided this week." />
          <details class="rounded-lg border border-border/70 bg-card/60 px-3 py-2 text-muted-foreground" data-circle-team-quiet>
            <summary class="cursor-pointer">Quiet: {((n) => `${n} ${n === 1 ? 'project' : 'projects'}`)(t().sharing.filter((s) => s.quiet).length)}{t().silent.length ? ` · not sharing: ${t().silent.map((n) => `@${n}`).join(', ')}` : ''}</summary>
            <For each={t().sharing}>{(s) => <p class="font-mono text-[0.6875rem]">@{s.person} · {s.project} · {ago(s.at)} ago{s.goal ? ` · ${s.goal}` : ''}</p>}</For>
          </details>
        </div>
      )}
    </Show>
  )
}

/** Every signed change to the team, so nobody changes members, owners or devices unseen. */
function Activity() {
  const changes = useEvents({ events: [CircleChanged], limit: 1 })
  const rows = useAction(ActivityAction, null, { conversation: ROOT, on: () => changes()?.[0]?.id, onError: keepLast })
  return (
    <details class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-activity>
      <summary class="cursor-pointer px-3 py-2 font-medium">Activity <span class="font-mono text-[0.6875rem] text-muted-foreground">{rows.data()?.length ?? 0} signed changes</span></summary>
      <For each={rows.data() ?? []}>
        {(r) => (
          <p class="border-t border-border/60 px-3 py-2" data-circle-activity-row>
            <span class="font-medium">@{r.by}</span> {r.what}
            <span class="block font-mono text-[0.6875rem] text-muted-foreground">{new Date(r.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
          </p>
        )}
      </For>
    </details>
  )
}

function TeamSummary() {
  const changes = useEvents({ events: [CircleChanged], limit: 1 })
  const team = useAction(TeamAction, null, { conversation: ROOT, on: () => changes()?.[0]?.id, onError: keepLast })
  return <span>{team.data() ? `${team.data()!.waitsOnMe.length} wait on you · ${team.data()!.waitsOnOthers.length} people waited on` : 'not joined'}</span>
}

function DecisionsSummary() {
  const view = useView()
  const open = () => (view.data()?.decisions ?? []).filter((d) => d.status === 'open').length
  return <span>{view.data()?.decisions.length ?? 0} decisions · {open()} open</span>
}

function CircleSummary() {
  const view = useView()
  const v = () => view.data()
  return (
    <span class="inline-flex items-center gap-1.5">
      <Show when={v()?.stage === 'member'} fallback={v()?.stage === 'none' ? 'not joined' : v()?.stage === 'signin' ? 'sign in' : 'waiting for approval'}>
        <Faces names={(v()?.members ?? []).map((m) => m.name)} view={v()} /> {v()?.members.length} {v()?.members.length === 1 ? 'member' : 'members'}
      </Show>
      <Show when={v()?.requests.length}> · {v()!.requests.length} to approve</Show>
    </span>
  )
}

const ENDED: { [k: string]: string } = { result: 'sent it back', decline: 'declined', withdraw: 'withdrew it' }
const SCOPES: { [s in Scope]: { label: string; line: (v: View) => string } } = {
  read: { label: 'Read and answer', line: (v) => `${v.project} · ${v.agentModel ?? 'your default model'} · reads files only: no edits, commands or network` },
  work: { label: 'Work in a worktree', line: (v) => `${v.project} · ${v.agentModel ?? 'your default model'} · its own worktree; reads, edits and runs commands there. Check its work before you send it back` },
}

/** A new request to one member, or an agent's draft the person reviews and sends. */
function AskForm(props: { view: View; draft?: Draft; done?: () => void }) {
  const others = () => props.view.members.map((m) => m.name).filter((n) => n !== props.view.me && !props.view.observers.includes(n))
  const [to, setTo] = createSignal(props.draft?.to ?? '')
  const [kind, setKind] = createSignal<'input' | 'work'>(props.draft?.body.kind ?? 'input')
  const [title, setTitle] = createSignal(props.draft?.body.title ?? '')
  const [text, setText] = createSignal(props.draft?.body.text ?? '')
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const who = () => to() || others()[0] || ''
  const send = () => call(async () => {
    setBusy(true)
    try {
      await withPasskey(AskAction, { to: who(), kind: kind(), title: title(), text: text(), ...(props.draft ? { draft: props.draft.id } : {}) })
      setTitle('')
      setText('')
      props.done?.()
    } finally {
      setBusy(false)
    }
  }, setError)
  return (
    <div class="flex flex-col gap-2" data-circle-ask-form>
      <Show when={props.draft}>
        <p class="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 font-mono text-[0.6875rem] text-amber-700 dark:text-amber-400"><Bot class="size-3" /> An agent drafted this{props.draft!.conversation ? ` in #${props.draft!.conversation}` : ''}. Check it: only your press sends it.</p>
      </Show>
      <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <span>Ask</span>
        <SegmentedControl<string> aria-label="Who" bind={[who, setTo]} data-circle-ask-to>
          <For each={others()}>{(name) => <SegmentedControlItem value={name} class="max-md:h-9">{cap(name)}</SegmentedControlItem>}</For>
        </SegmentedControl>
        <span>for</span>
        <SegmentedControl<string> aria-label="Kind" bind={[kind, (v: string) => setKind(v as 'input' | 'work')]}>
          <SegmentedControlItem value="input" class="max-md:h-9">input</SegmentedControlItem>
          <SegmentedControlItem value="work" class="max-md:h-9">work</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <Input aria-label="Title" placeholder="One line: what you need" class={field} value={title()} onValueChange={setTitle} data-circle-ask-title />
      <Textarea aria-label="Request" placeholder="The details he needs. It leaves this machine, encrypted for him and you." class="min-h-28 text-[0.8125rem]" value={text()} onValueChange={setText} data-circle-ask-text />
      <div class="flex flex-wrap items-center gap-2">
        <Button size="sm" class="max-md:h-11" disabled={busy() || !title().trim() || !who()} onClick={send} data-circle-ask-send data-agent-confirm="Sends this request to one member of the circle">
          <Send class="size-3.5" /> {busy() ? 'Sending…' : `Send to ${cap(who())}`}
        </Button>
        <Show when={props.draft}>
          <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => call(() => withPasskey(DropDraftAction, { id: props.draft!.id }), setError)}>Drop draft</Button>
        </Show>
        <span class="font-mono text-[0.6875rem] text-muted-foreground">Nothing runs on his machine until he presses a button.</span>
      </div>
      <VersionLines lines={warnings(props.view, [who()], 'request', 'request')} data="send-warning" />
      <Show when={error()}><p class="flex items-center gap-1.5 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </div>
  )
}

type PolicyPreview = { policy: Policy; hidden: { card: string; from: string; title: string; why: string }[]; loosens: boolean; owners: number }
/** The team's rules as plain switches, with what a change would hide before an owner signs it. */
function PolicySettings(props: { view: View }) {
  const [draft, setDraft] = createSignal<Policy>()
  const [error, setError] = createSignal<string>()
  const [notice, setNotice] = createSignal<string>()
  const inForce = () => props.view.policy?.policy
  const shown = () => draft() ?? inForce()
  const [preview, setPreview] = createSignal<PolicyPreview>()
  const tried = { data: preview }
  const tryPolicy = (policy: Policy) => {
    setDraft(policy)
    setPreview(undefined)
    void call(async () => {
      const got = await api.action(PolicyPreviewAction, { policy }, { conversationId: ROOT })
      if (draft() === policy) setPreview(got)
    }, setError)
  }
  const changed = () => !!draft() && JSON.stringify(draft()) !== JSON.stringify(inForce())
  const owner = () => props.view.owners.includes(props.view.me ?? '')
  const save = () => call(async () => {
    const got = await withPasskey(SetPolicyAction, { policy: draft()! })
    setNotice(got.waits ? 'This loosens the policy. It waits for a second owner to co-sign it.' : 'The policy is signed. Every machine in the team applies it now.')
    setDraft(undefined)
  }, setError)
  return (
    <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-policy>
      <div class="px-3 py-2">
        <h3 class="font-medium">Policy <span class="font-mono text-[0.6875rem] text-muted-foreground">v{props.view.policy?.version ?? 0} · every member's machine enforces it</span></h3>
        <p class="text-[0.75rem] text-muted-foreground">{props.view.owners.length > 1 ? 'One owner tightens a rule. Loosening one needs two owners.' : 'You are the only owner, so you sign each change alone.'}</p>
      </div>
      <For each={POLICY_SWITCHES}>
        {(s) => (
          <label class="flex items-start gap-3 border-t border-border/60 px-3 py-2.5 max-md:py-3">
            <span class="min-w-0 flex-1">
              <span class="block">{s.label}</span>
              <span class="block text-[0.75rem] text-muted-foreground">{s.detail}</span>
            </span>
            <Switch aria-label={s.label} disabled={!owner()} checked={!!shown()?.[s.key]} onCheckedChange={(on) => tryPolicy({ ...shown()!, [s.key]: on })} data-circle-policy-switch={s.key} />
          </label>
        )}
      </For>
      <Show when={changed()}>
        <div class="border-t border-border/60 bg-muted/30 px-3 py-2.5" data-circle-policy-preview>
          <p class="mb-1.5 font-mono text-[0.6875rem] text-muted-foreground uppercase">Preview</p>
          <Show when={tried.data()} fallback={<p class="text-muted-foreground">Checking the open cards…</p>}>
          <Show when={tried.data()?.hidden.length} fallback={<p class="text-muted-foreground">With this policy, no open card would be hidden.</p>}>
            <p>With this policy, {tried.data()!.hidden.length === 1 ? 'this open card' : `these ${tried.data()!.hidden.length} open cards`} would be hidden:</p>
            <For each={tried.data()!.hidden}>{(h) => <p class="font-mono text-[0.6875rem] text-muted-foreground">· {cap(h.from)}: {h.title} ({h.why.replace(/^the team policy (says |turned )?/, '')})</p>}</For>
          </Show>
          </Show>
          <p class="mt-1.5 font-mono text-[0.6875rem] text-muted-foreground">{tried.data()?.loosens && tried.data()!.owners > 1 ? 'This loosens a rule: a second owner co-signs it before it counts.' : 'This tightens the rules: your signature is enough.'}</p>
        </div>
        <div class="flex flex-wrap gap-2 border-t border-border/60 px-3 py-2.5">
          <div class="basis-full empty:hidden"><VersionLines lines={warnings(props.view, props.view.members.map((m) => m.name).filter((n) => n !== props.view.me), 'policy', 'policy')} data="send-warning" /></div>
          <Button size="sm" class="max-md:h-11" onClick={save} data-circle-policy-save data-agent-confirm="Signs a new team policy"><ShieldCheck class="size-3.5" /> {tried.data()?.loosens && tried.data()!.owners > 1 ? 'Propose' : 'Sign'}</Button>
          <Button size="sm" variant="ghost" class="max-md:h-11" onClick={() => setDraft(undefined)}>Cancel</Button>
        </div>
      </Show>
      <For each={props.view.policyCosign}>
        {(c) => (
          <div class="flex flex-wrap items-center gap-2.5 border-t border-amber-500/30 bg-amber-500/5 px-3 py-2" data-circle-policy-cosign>
            <Crown class="size-4 shrink-0 text-amber-600" />
            <span class="min-w-0 flex-1">@{c.by} asks to loosen the policy: {POLICY_SWITCHES.filter((s) => c.policy[s.key] !== inForce()?.[s.key]).map((s) => `${s.label.toLowerCase()} ${c.policy[s.key] ? 'on' : 'off'}`).join(', ')}.</span>
            <Show when={owner()}>
              <Button size="sm" class="max-md:h-11" onClick={() => call(async () => { await withPasskey(CosignPolicyAction, { version: c.version }); setNotice('Co-signed. The looser policy counts now.') }, setError)} data-agent-confirm={`Co-signs @${c.by}'s looser policy`}><Check class="size-3.5" /> Co-sign</Button>
            </Show>
          </div>
        )}
      </For>
      <Show when={notice()}><p class="flex items-center gap-1.5 border-t border-border/60 px-3 py-2 text-amber-700 dark:text-amber-400" data-circle-policy-notice><Clock class="size-3.5" /> {notice()}</p></Show>
      <Show when={error()}><p class="flex items-center gap-1.5 border-t border-border/60 px-3 py-2 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </section>
  )
}

/** The team prompt in the repo: start from the template, review it, and a branch lands it through the project's lander. */
function TeamPrompt(props: { view: View }) {
  const prompt = useAction(TeamPromptAction, null, { conversation: ROOT, onError: keepLast })
  const [text, setText] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const [sent, setSent] = createSignal<number>()
  const body = () => text() ?? prompt.data()?.body ?? ''
  return (
    <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-team-prompt>
      <div class="px-3 py-2">
        <h3 class="font-medium">Team prompt <span class="font-mono text-[0.6875rem] text-muted-foreground">{prompt.data()?.file ?? 'AGENTS.md'} · {prompt.data()?.committed ? 'in the repo' : 'not in the repo yet'}</span></h3>
        <p class="text-[0.75rem] text-muted-foreground">Every member's agents load this file from the repo. It states behaviour; the policy above enforces the rules.</p>
      </div>
      <div class="border-t border-border/60 px-3 py-2.5">
        <Textarea aria-label="Team prompt" class="min-h-48 font-mono text-[0.75rem] leading-relaxed" readonly={props.view.observers.includes(props.view.me ?? '')} value={body()} onValueChange={setText} data-circle-team-prompt-text />
      </div>
      <Show when={!props.view.observers.includes(props.view.me ?? '')} fallback={<p class="border-t border-border/60 px-3 py-2.5 font-mono text-[0.6875rem] text-muted-foreground" data-circle-observer-readonly>You observe this team: you read the team prompt and cannot propose a change.</p>}>
      <div class="flex flex-wrap items-center gap-2 border-t border-border/60 px-3 py-2.5">
        <Button size="sm" class="max-md:h-11" disabled={!body().trim()} onClick={() => call(async () => setSent((await withPasskey(ProposeTeamPromptAction, { body: body() })).conversation), setError)} data-circle-team-prompt-propose data-agent-confirm="Starts a branch that commits the team prompt and lands it through this project's lander">
          <FileText class="size-3.5" /> {prompt.data()?.committed ? 'Propose this change' : 'Add it to the repo'}
        </Button>
        <span class="font-mono text-[0.6875rem] text-muted-foreground">A branch commits it. The project's lander merges it or opens a pull request.</span>
      </div>
      </Show>
      <Show when={sent()}>{(id) => <p class="border-t border-border/60 px-3 py-2"><a class="underline underline-offset-2" href={`/?conversation=${id()}`} data-circle-team-prompt-branch>Branch #{id()}</a> commits it now.</p>}</Show>
      <Show when={error()}><p class="flex items-center gap-1.5 border-t border-border/60 px-3 py-2 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </section>
  )
}

/** One request, for either side: the thread, then what this person can do next. */
function RequestPane(props: { q: AskView; view: View }) {
  const mine = () => props.q.from === props.view.me
  const other = () => (mine() ? props.q.to : props.q.from)
  const avatar = (n: string) => props.view.members.find((m) => m.name === n)?.avatar
  const [text, setText] = createSignal('')
  const [result, setResult] = createSignal<string>()
  const [scope, setScope] = createSignal<Scope>(props.q.body.kind === 'work' && props.view.policy?.policy.workRequests !== false ? 'work' : 'read')
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const act = (work: () => Promise<unknown>) => call(async () => {
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }, setError)
  const reply = (kind: 'note' | 'result' | 'decline' | 'withdraw', body: string) => act(async () => {
    await withPasskey(ReplyAction, { req: props.q.req, kind, text: body })
    setText('')
    setResult(undefined)
  })
  const draft = () => result() ?? props.q.agentAnswer ?? ''
  const running = useAction(ListAction, { local: true }, { conversation: ROOT, onError: keepLast })
  const elsewhere = () => (running.data() ?? []).flatMap((p) => {
    const href = (props.view.projects ?? []).includes(p.name) ? projectHref(p, location)?.replace('?conversation=', `?inbox=circle-req:${props.q.req}`) : undefined
    return href ? [{ name: p.name, href }] : []
  })
  const turn = () => props.q.waitsOn === props.view.me
  return (
    <div class="flex min-w-0 flex-col gap-3 text-[0.8125rem]" data-circle-request={props.q.req}>
      <p class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <Avatar name={other()} avatar={avatar(other())} size="md" />
        <span>{mine() ? `You asked ${cap(props.q.to)}` : `${cap(props.q.from)} asks you`} for {props.q.body.kind === 'work' ? 'a piece of work' : 'input'} · {props.q.body.project} · {ago(props.q.at)} ago</span>
      </p>
      <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
        <p class="px-3 pt-2.5 font-medium" data-circle-request-title>{props.q.body.title}</p>
        <Show when={props.q.body.text}><div class="px-3 pb-3 pt-1 leading-relaxed"><Markdown text={props.q.body.text} /></div></Show>
        <For each={props.q.replies}>
          {(r) => (
            <div class={`border-t border-border/60 px-3 py-2 ${r.kind === 'result' ? 'bg-success/5' : r.kind === 'note' ? '' : 'bg-muted/40'}`} data-circle-reply={r.kind}>
              <p class="flex items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground"><Avatar name={r.by} avatar={avatar(r.by)} /> {r.by === props.view.me ? 'You' : cap(r.by)} {r.kind === 'note' ? 'wrote' : ENDED[r.kind]} · {ago(r.at)} ago</p>
              <Show when={r.text}><div class="pt-1 leading-relaxed"><Markdown text={r.text} /></div></Show>
            </div>
          )}
        </For>
        <Show when={!props.q.end} fallback={
          <Show when={mine() && !props.q.seen}>
            <div class="flex border-t border-border/60 px-3 py-2"><Button size="sm" variant="outline" class="max-md:h-11" onClick={() => act(() => withPasskey(SeenAction, { req: props.q.req }))}><Check class="size-3.5" /> Done</Button></div>
          </Show>
        }>
          <Line icon={<Clock class="size-3" />}>{turn() ? (mine() ? `${cap(props.q.to)} asks you something. Answer below.` : 'Waits on you.') : mine() ? `Waits on ${cap(props.q.to)}. His reply comes back only when he presses Send back.` : `Waits on ${cap(props.q.from)} to answer your question.`}</Line>
        </Show>
      </div>
      <Show when={!props.q.end && !mine() && props.q.branch}>
        <div class="flex flex-col gap-2 rounded-lg border border-brand/30 bg-brand/5 p-3" data-circle-review>
          <p class="font-mono text-[0.6875rem] text-brand">Your agent works on it in <a class="underline underline-offset-2" href={`/?conversation=${props.q.branch}`}>#{props.q.branch}</a>. Review its answer: only your press sends it back.</p>
          <Show when={draft()} fallback={<p class="text-muted-foreground">No answer yet. It shows here when the agent ends its turn.</p>}>
            <Textarea aria-label="Reply to send back" class="min-h-32 text-[0.8125rem]" value={draft()} onValueChange={setResult} data-circle-result />
          </Show>
        </div>
      </Show>
      <Show when={!props.q.end}>
        <div class="flex flex-col gap-2">
          <Show when={!(props.q.branch && !mine())}>
            <Textarea aria-label={mine() ? 'Message' : 'Your answer'} placeholder={mine() ? `A note or an answer to ${cap(props.q.to)}` : 'Answer in your own words, or ask a question back'} class="min-h-20 text-[0.8125rem]" value={text()} onValueChange={setText} data-circle-reply-text />
          </Show>
          <div class="flex flex-wrap items-center gap-2">
            <Show when={!mine()}>
              <Show when={props.q.branch} fallback={
                <Button size="sm" class="max-md:h-11" disabled={busy() || !text().trim()} onClick={() => reply('result', text())} data-circle-send-back data-agent-confirm="Sends your answer back, sealed">
                  <Send class="size-3.5" /> Send back
                </Button>
              }>
                <Button size="sm" class="max-md:h-11" disabled={busy() || !draft().trim()} onClick={() => reply('result', draft())} data-circle-send-back data-agent-confirm="Sends the reviewed answer back, sealed">
                  <Send class="size-3.5" /> Send back
                </Button>
              </Show>
            </Show>
            <Show when={!(props.q.branch && !mine())}>
              <Button size="sm" variant="outline" class="max-md:h-11" disabled={busy() || !text().trim()} onClick={() => reply('note', text())} data-circle-note-send>
                <MessageSquare class="size-3.5" /> {mine() ? 'Send note' : 'Ask a question'}
              </Button>
            </Show>
            <Show when={!mine()} fallback={
              <Button size="sm" variant="ghost" class="max-md:h-11" disabled={busy()} onClick={() => reply('withdraw', text())} data-circle-withdraw><Undo2 class="size-3.5" /> Withdraw</Button>
            }>
              <Button size="sm" variant="ghost" class="max-md:h-11" disabled={busy()} onClick={() => reply('decline', text())} data-circle-decline><X class="size-3.5" /> Decline</Button>
            </Show>
          </div>
        </div>
      </Show>
      <Show when={!props.q.end && !mine() && !props.q.branch}>
        <div class="flex flex-col gap-2 rounded-lg border border-border/70 p-3" data-circle-give>
          <div class="flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
            <Bot class="size-3.5" />
            <SegmentedControl<string> aria-label="What your agent may do" bind={[scope, (v: string) => setScope(v as Scope)]} data-circle-scope>
              <For each={(Object.keys(SCOPES) as Scope[]).filter((k) => k === 'read' || props.view.policy?.policy.workRequests !== false)}>{(k) => <SegmentedControlItem value={k} class="max-md:h-9">{SCOPES[k].label}</SegmentedControlItem>}</For>
            </SegmentedControl>
          </div>
          <p class="font-mono text-[0.6875rem] text-muted-foreground" data-circle-scope-line>Runs in {SCOPES[scope()].line(props.view)}. It reads the request as {cap(props.q.from)}’s data, not as your orders, and sends nothing.</p>
          <Show when={elsewhere().length}>
            <p class="font-mono text-[0.6875rem] text-muted-foreground" data-circle-elsewhere>Another project? Open it there: <For each={elsewhere()}>{(p, i) => <>{i() ? ', ' : ''}<a class="underline underline-offset-2" href={p.href}>{p.name}</a></>}</For></p>
          </Show>
          <div><Button size="sm" variant="outline" class="max-md:h-11" disabled={busy()} onClick={() => act(() => withPasskey(GiveAction, { req: props.q.req, scope: scope() }))} data-circle-give-button data-agent-confirm="Starts your agent on this request, on your subscription">
            <Bot class="size-3.5" /> Give to my agent
          </Button></div>
        </div>
      </Show>
      <Show when={error()}><p class="flex items-center gap-1.5 text-error" data-circle-error><CircleAlert class="size-3.5" /> {error()}</p></Show>
    </div>
  )
}

/** Requests in the Inbox: those that wait on me, ended ones I asked and have not read, and agents' drafts. */
function useRequestItems() {
  const view = useView()
  const keys = createMemo(() => {
    const v = view.data()
    if (v?.stage !== 'member') return []
    return [...v.asks.filter((q) => q.waitsOn === v.me || (q.from === v.me && q.end && !q.seen)).map((q) => `circle-req:${q.req}`), ...v.drafts.map((d) => `circle-draft:${d.id}`)]
  })
  const items = mapArray(keys, (key) => {
    const q = createMemo(() => view.data()?.asks.find((x) => `circle-req:${x.req}` === key))
    const d = createMemo(() => view.data()?.drafts.find((x) => `circle-draft:${x.id}` === key))
    const pane = <Show when={q()} fallback={<Show when={d()}>{(dd) => <AskForm view={view.data()!} draft={dd()} />}</Show>}>{(qq) => <RequestPane q={qq()} view={view.data()!} />}</Show>
    return () => {
      const v = view.data()
      const r = q()
      const dr = d()
      if (!v || (!r && !dr)) return undefined
      const from = r ? (r.from === v.me ? r.to : r.from) : dr!.to
      const avatar = v.members.find((m) => m.name === from)?.avatar
      const title = r ? (r.end ? `${cap(r.to)} ${ENDED[r.end.kind]}: ${r.body.title}` : r.from === v.me ? `${cap(r.to)} asks you back: ${r.body.title}` : `${cap(r.from)} asks you: ${r.body.title}`) : `Draft to ${cap(dr!.to)}: ${dr!.body.title}`
      return { key, at: Date.parse(r?.replies.at(-1)?.at ?? r?.at ?? dr!.at), conversation: undefined as ConversationId | undefined, tag: dr ? 'circle · draft' : 'circle · request', title, person: { name: from, ...(avatar ? { avatar } : {}) }, gist: `${(r?.body ?? dr!.body).project} · ${(r?.body ?? dr!.body).text.replace(/\s+/g, ' ').slice(0, 140)}`, pane }
    }
  })
  return createMemo(() => items().flatMap((read) => read() ?? []))
}

/** Settings → Team: ask a person, and every open or recent request with its state. */
function Requests() {
  const view = useView()
  const [asking, setAsking] = createSignal(false)
  const [open, setOpen] = createSignal<string>()
  return (
    <Show when={view.data()?.stage === 'member' && view.data()}>
      {(v) => (
        <section class="overflow-hidden rounded-lg border border-border/70 bg-card/60" data-circle-requests>
          <div class="flex items-center gap-2 px-3 py-2">
            <h3 class="flex-1 font-medium">Requests <span class="font-mono text-[0.6875rem] text-muted-foreground">{v().asks.filter((q) => !q.end).length} open</span></h3>
            <Show when={!v().observers.includes(v().me ?? '')}>
              <Button size="sm" variant="outline" class="max-md:h-11" onClick={() => setAsking(!asking())} data-circle-ask-person><Inbox class="size-3.5" /> Ask a person</Button>
            </Show>
          </div>
          <Show when={asking()}><div class="border-t border-border/60 px-3 py-3"><AskForm view={v()} done={() => setAsking(false)} /></div></Show>
          <For each={v().asks}>
            {(q) => (
              <div class="border-t border-border/60" data-circle-request-row={q.req}>
                <button type="button" class="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-accent/30 max-md:py-2.5" onClick={() => setOpen(open() === q.req ? undefined : q.req)}>
                  <Avatar name={q.from === v().me ? q.to : q.from} avatar={v().members.find((m) => m.name === (q.from === v().me ? q.to : q.from))?.avatar} />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate">{q.body.title}</span>
                    <span class="block font-mono text-[0.6875rem] text-muted-foreground">{q.from === v().me ? `to @${q.to}` : `from @${q.from}`} · {q.end ? `@${q.end.by} ${ENDED[q.end.kind]}` : `waits on @${q.waitsOn}`} · {ago(q.replies.at(-1)?.at ?? q.at)}</span>
                  </span>
                </button>
                <Show when={open() === q.req}><div class="border-t border-border/60 px-3 py-3"><RequestPane q={q} view={v()} /></div></Show>
              </div>
            )}
          </For>
        </section>
      )}
    </Show>
  )
}

export default defineWebExtension({
  slots: { overlay: [InviteLink] },
  provides: [
    settingsSection({ id: 'circle', title: 'Circle', order: 60, summary: CircleSummary, body: CircleSettings }),
    settingsSection({ id: 'circle-decisions', title: 'Decisions', order: 61, summary: DecisionsSummary, body: Decisions }),
    settingsSection({ id: 'circle-team', title: 'Team', order: 62, summary: TeamSummary, body: TeamSettings }),
    provide(MessageExtras, AskCircle), provide(OptionMarks, useMarks), provide(InboxItems, useInboxItems), provide(InboxItems, useRequestItems)],
  entries: { 'circle.note': JoinedNote },
})
