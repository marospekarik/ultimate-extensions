/** @jsxImportSource @solidjs/web */
import { LoaderCircle, Play } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, mapArray, Match, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import {
  actionRef,
  api,
  definePoint,
  defineWebExtension,
  docRef,
  errorMessage,
  events,
  formatAgo,
  keepLast,
  openPanel,
  provide,
  ROOT,
  showSurface,
  switchConversation,
  useAction,
  useDocOf,
  useEnabled,
  useExtensionUiState,
  writingAs,
} from '@/sdk/solid'
import { nextSince, owedServers, owedTodos, rowOf } from './items.ts'
import type { Owed, Server, Todo } from './items.ts'

/** The `mcp` and `todos` extensions' refs, declared by name: a user extension can't import their `refs.ts`. */
const StatusAction = actionRef<null, Server[]>('mcp', 'status')
const SignInAction = actionRef<{ name: string }, { url?: string }>('mcp', 'signIn')
const CompleteSignInAction = actionRef<{ name: string; redirectUrl: string }, Server[]>('mcp', 'completeSignIn')
const TodosDoc = docRef<{ next: number; items: Todo[] }>('todos')
const DoneAction = actionRef<{ id: number }, Todo>('todos', 'done')
const StandingAction = actionRef<{ name: string }, ConversationId>('subagents', 'standing')

/** The Inbox's `InboxItems` point (`extensions/inbox/points.web.ts`), declared by its id. */
type InboxItem = { key: string; at: number; conversation?: ConversationId; tag: string; title: string; gist?: string; pane: JSX.Element }
const InboxItems = definePoint<null, InboxItem[]>('inbox.items')

const muted = 'font-sans text-[13px] leading-relaxed text-foreground/90'

/** Runs one write with a busy flag and an inline error, then refreshes the read it changed. */
function useRun(refresh: () => void) {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return { busy, error, run }
}

function Failure(props: { error?: string }) {
  return (
    <Show when={props.error}>
      <p class="font-mono text-[11px] leading-snug text-error">{props.error}</p>
    </Show>
  )
}

function SignInPane(props: { server: Server; refresh: () => void }) {
  const { busy, error, run } = useRun(props.refresh)
  let pasted: HTMLInputElement | undefined
  const signIn = () => {
    const name = props.server.name
    const tab = window.open('', '_blank')
    return run(async () => {
      try {
        const { url } = await api.action(SignInAction, { name }, { conversationId: ROOT })
        if (tab && url) {
          tab.opener = null
          tab.location.href = url
        } else tab?.close()
      } catch (failure) {
        tab?.close()
        throw failure
      }
    })
  }
  const finish = () => {
    const name = props.server.name
    const redirectUrl = pasted?.value.trim() ?? ''
    return run(() => api.action(CompleteSignInAction, { name, redirectUrl }, { conversationId: ROOT }))
  }
  return (
    <div class="flex flex-col gap-2.5">
      <p class={muted}>
        The server answered that it needs an OAuth sign-in. Until you sign in, agents can’t use its tools. Sign-in opens its
        page in a new tab; tokens are stored on this machine only.
      </p>
      <div class="flex items-center gap-1.5">
        <Button aria-label={`Sign in to ${props.server.name}`} class="h-7 gap-1.5 px-2.5 text-[12px]" disabled={busy()} onClick={signIn} size="sm">
          <Show when={busy()}>
            <LoaderCircle class="size-3.5 animate-spin" />
          </Show>
          {props.server.signingIn ? 'Sign in again' : 'Sign in'}
        </Button>
      </div>
      <Show when={props.server.signingIn}>
        <p class="font-sans text-[12px] leading-snug text-muted-foreground">
          On a phone or another device, the sign-in ends on a page that does not load: paste its address here.
        </p>
        <Form class="flex items-center gap-1.5">
          <Input
            aria-label={`Redirect URL for ${props.server.name}`}
            placeholder="http://127.0.0.1:…/callback?code=…"
            ref={(element) => {
              pasted = element
            }}
          />
          <Button class="h-7 px-2.5 text-[12px]" disabled={busy()} onClick={finish} size="sm" type="submit" variant="outline">
            Finish
          </Button>
        </Form>
      </Show>
      <Failure error={error()} />
    </div>
  )
}

function KeyPane(props: { server: Server; name: string }) {
  return (
    <div class="flex flex-col gap-2.5">
      <p class={muted}>
        The <span class="font-mono text-[12px]">{props.server.name}</span> server’s settings use{' '}
        <span class="font-mono text-[12px]">{'${' + props.name + '}'}</span>, and Secrets has no value for it. Saving it there
        connects the server again.
      </p>
      <div>
        <Button class="h-7 px-2.5 text-[12px]" onClick={() => events.emit('secrets:open', { name: props.name })} size="sm">
          Add {props.name}
        </Button>
      </div>
    </div>
  )
}

function TodoRow(props: { todo: Todo }) {
  const { busy, error, run } = useRun(() => {})
  return (
    <li class="flex min-w-0 flex-col gap-1 border-b border-border/70 py-2 last:border-b-0">
      <div class="flex min-w-0 items-start gap-2">
        <span class="min-w-0 flex-1 font-sans text-[13px] leading-snug text-foreground/90">{props.todo.text}</span>
        <span class="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{formatAgo(props.todo.at)}</span>
        <Button
          aria-label={`Ask @ultimate to help with to-do #${props.todo.id}: ${props.todo.text}`}
          class="h-6 shrink-0 gap-1.5 px-2 text-[11.5px]"
          disabled={busy()}
          onClick={(_, details) => {
            const todo = props.todo
            const source = details.source
            return run(async () => {
              const id = await api.action(StandingAction, { name: 'ultimate' })
              events.emit('ultimate:sent', { conversationId: id })
              await writingAs(source, () => api.submit(`Help me with to-do #${todo.id}: ${todo.text}`, 'followUp', id))
              writingAs(source, () => {
                showSurface('agent')
                switchConversation(id)
              })
            })
          }}
          size="sm"
          title="Ask @ultimate to help with this"
          variant="outline"
        >
          <Play class="size-3" />
          Start
        </Button>
        <Button
          aria-label={`Mark to-do #${props.todo.id} done`}
          class="h-6 shrink-0 gap-1.5 px-2 text-[11.5px]"
          disabled={busy()}
          onClick={() => {
            const id = props.todo.id
            return run(() => api.action(DoneAction, { id }, { conversationId: ROOT }))
          }}
          size="sm"
          variant="outline"
        >
          <Show when={busy()}>
            <LoaderCircle class="size-3 animate-spin" />
          </Show>
          Done
        </Button>
      </div>
      <Failure error={error()} />
    </li>
  )
}

function TodosPane(props: { todos: Todo[] }) {
  return (
    <div class="flex flex-col gap-2">
      <p class="font-sans text-[12px] text-muted-foreground">This project’s to-dos for you. The row leaves once all are ticked.</p>
      <ul class="flex flex-col">
        <For each={props.todos} keyed={(todo) => todo.id}>
          {(todo) => <TodoRow todo={todo()} />}
        </For>
      </ul>
      <div>
        <Button class="h-7 px-2.5 text-[12px]" onClick={() => openPanel('todos')} size="sm" variant="ghost">
          Open To-dos
        </Button>
      </div>
    </div>
  )
}

/**
 * MCP servers that wait on a sign-in or a missing secret, and the user's open to-dos, as Inbox items. The MCP status
 * carries no time, so the first time this project saw a server waiting is kept in UI state as its age.
 */
function useInboxItems() {
  const mcpOn = useEnabled('mcp')
  const todosOn = useEnabled('todos')
  const status = useAction(StatusAction, null, { conversation: ROOT, every: () => (mcpOn() ? 30_000 : undefined), focus: true, onError: keepLast })
  const todos = useDocOf(() => ROOT, TodosDoc)
  const [since, setSince] = useExtensionUiState<Record<string, number>>('since', {})
  const servers = createMemo(() => (mcpOn() ? owedServers(status.data()) : []))
  const owed = createMemo<Owed[]>(() => [...servers(), ...(todosOn() ? owedTodos(todos()?.items) : [])])
  createEffect(
    () => (status.data() ? nextSince(since(), servers().map((item) => item.key), Date.now()) : undefined),
    (next) => {
      if (next) writingAs('app', () => setSince(next))
    },
  )
  const refresh = () => void status.refetch()
  const items = mapArray(
    () => owed().map((item) => item.key),
    (key) => {
      const item = createMemo(() => owed().find((each) => each.key === key))
      const pane = (
        <Switch>
          <Match when={item()?.kind === 'todos' && item()}>
            {(entry) => <TodosPane todos={(entry() as Extract<Owed, { kind: 'todos' }>).todos} />}
          </Match>
          <Match when={item()?.kind === 'sign-in' && item()}>
            {(entry) => <SignInPane server={(entry() as Extract<Owed, { kind: 'sign-in' }>).server} refresh={refresh} />}
          </Match>
          <Match when={item()?.kind === 'key' && item()}>
            {(entry) => {
              const key = () => entry() as Extract<Owed, { kind: 'key' }>
              return <KeyPane server={key().server} name={key().name} />
            }}
          </Match>
        </Switch>
      )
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
