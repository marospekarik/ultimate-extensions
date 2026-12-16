/** @jsxImportSource @solidjs/web */
import { GitMerge, LoaderCircle, TriangleAlert } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, api, cn, defineWebExtension, errorMessage, events, formatAgo, keepLast, showSurface, switchConversation, useAction, writingAs, type SolidEntryProps } from '@/sdk/solid'
import { MergeAction, NOTE_KIND, StateAction, STARTED_KIND } from './refs.ts'
import type { MergeState, Run } from './refs.ts'

const [open, setOpen] = createSignal(false)
const [busy, setBusy] = createSignal(false)
const [error, setError] = createSignal<string>()

const runLine: Record<Run['state'], string> = {
  merging: 'merging in a worktree',
  queued: 'queued for the lander, no agent',
  landed: 'landed',
  failed: 'a check failed: the branch fixes it',
  handed: 'handed to @ultimate',
}

async function merge(refetch: () => unknown, source: string) {
  setBusy(true)
  setError(undefined)
  try {
    const run = await api.action(MergeAction, null, { conversationId: ROOT })
    if (run.state === 'handed')
      writingAs(source, () => {
        events.emit('ultimate:sent', { conversationId: run.conversation })
        showSurface('agent')
        switchConversation(run.conversation)
      })
  } catch (failure) {
    setError(errorMessage(failure))
  } finally {
    setBusy(false)
    void refetch()
  }
}

function Panel(props: { state: MergeState; refetch: () => unknown }) {
  const run = () => props.state.run
  const live = () => run() && run()!.state !== 'handed' && run()!.state !== 'landed'
  return (
    <div class="text-[11.5px]" data-upstream-merge-panel>
      <div class="space-y-0.5 border-b border-border/70 px-3 py-2">
        <div class="section-label">Upstream merge</div>
        <div class="text-muted-foreground">
          {props.state.behind} new on origin/{props.state.branch}, {props.state.ahead} of ours. Merge now merges with no agent and lands through the lander's checks.
        </div>
      </div>
      <Show when={props.state.commits.length}>
        <ul class="space-y-0.5 border-b border-border/70 px-3 py-2">
          <For each={props.state.commits} keyed={(commit) => commit.sha}>
            {(commit) => (
              <li class="flex min-w-0 gap-2">
                <span class="shrink-0 text-muted-foreground/70">{commit().sha}</span>
                <span class="min-w-0 truncate text-foreground/85">{commit().subject}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.state.reasons.length}>
        <div class="space-y-0.5 border-b border-border/70 px-3 py-2" data-upstream-merge-reasons>
          <div class="flex items-center gap-1.5 text-warning">
            <TriangleAlert class="size-3 shrink-0" />
            Needs @ultimate: this range has
          </div>
          <For each={props.state.reasons} keyed={(reason) => reason}>{(reason) => <div class="break-words pl-4 text-foreground/85">{reason()}</div>}</For>
        </div>
      </Show>
      <Show when={run()}>
        <div class="border-b border-border/70 px-3 py-2 text-muted-foreground" data-upstream-merge-run={run()!.state}>
          Last: {run()!.range} · {runLine[run()!.state]}
          {run()!.state === 'landed' ? (run()!.fixed ? ' after its branch fixed a check' : ', no agent') : ''}
          <Show when={run()!.conversation}>
            {' · '}
            <button class="text-brand hover:underline" onClick={() => switchConversation(run()!.conversation)} type="button">
              #{run()!.conversation}
            </button>
          </Show>
          {' · '}
          {formatAgo(run()!.at)}
          <Show when={run()!.reason}>
            <div class="break-words text-error/85">{run()!.reason!.split('\n')[0]}</div>
          </Show>
        </div>
      </Show>
      <div class="space-y-1 p-2">
        <Button
          class="h-8 w-full font-sans text-[12px]"
          disabled={busy() || !!props.state.refused || !props.state.behind || !!live()}
          onClick={(_event, { source }) => merge(props.refetch, source)}
        >
          {busy() ? <LoaderCircle class="size-3 animate-spin" /> : <GitMerge class="size-3" />}
          {props.state.reasons.length ? 'Merge with @ultimate' : 'Merge now'}
        </Button>
        <Show when={props.state.refused}>
          <p class="px-1 text-[11px] text-muted-foreground">{props.state.refused}</p>
        </Show>
        <Show when={error()}>
          <p class="px-1 text-[11px] break-words text-error/85">{error()}</p>
        </Show>
      </div>
    </div>
  )
}

function Chip() {
  const { data, refetch } = useAction(StateAction, null, { conversation: ROOT, onError: keepLast, every: 60_000 })
  const shown = () => {
    const state = data()
    return state && (state.behind > 0 || (state.run && state.run.state !== 'landed' && state.run.state !== 'handed')) ? state : undefined
  }
  return (
    <Show when={shown()}>
      {(state) => (
        <Popover onOpenChange={setOpen} open={open()}>
          <StatusPopoverTrigger
            aria-label="Merge upstream"
            class={cn(state().reasons.length ? 'text-warning hover:text-warning data-open:text-warning' : 'text-brand hover:text-brand data-open:text-brand')}
            data-upstream-merge
            title="Merge origin into the clone with no agent"
          >
            {busy() || state().run?.state === 'merging' || state().run?.state === 'queued' ? <LoaderCircle class="size-3 animate-spin" /> : <GitMerge class="size-3" />}
            {state().run?.state === 'queued' ? 'merging' : `merge ${state().behind}`}
          </StatusPopoverTrigger>
          <PopoverContent align="end" class="w-[26rem] max-w-[calc(100vw-1rem)] p-0 font-mono" side="top">
            <Show when={open()}>
              <Panel refetch={refetch} state={state()} />
            </Show>
          </PopoverContent>
        </Popover>
      )}
    </Show>
  )
}

function Note(props: SolidEntryProps) {
  const data = () => props.entry.data as { sha?: string; range?: string; branch?: number; commits?: number; fixed?: boolean } | undefined
  const landed = () => props.entry.kind === NOTE_KIND
  return (
    <div class="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground" data-upstream-merge-entry={landed() ? 'landed' : 'started'}>
      <GitMerge class="size-3 shrink-0 text-brand" />
      <span class="min-w-0 truncate">
        {landed()
          ? `upstream merge landed${data()?.fixed ? ' after its branch fixed a check' : ', no agent'} · ${data()?.range} → ${data()?.sha?.slice(0, 9)} · #${data()?.branch}`
          : `upstream merge with no agent · ${data()?.range} · ${data()?.commits} commits · submitted to the lander`}
      </span>
    </div>
  )
}

export default defineWebExtension({
  slots: { 'statusline.right': [{ component: Chip, order: -3 }] },
  entries: { [NOTE_KIND]: Note, [STARTED_KIND]: Note },
  commands: [{ id: 'upstream-merge.open', title: 'Merge upstream now', run: () => void setOpen(true) }],
})
