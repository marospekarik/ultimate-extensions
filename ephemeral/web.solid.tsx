/** @jsxImportSource @solidjs/web */
import { Box, FileText, SquareArrowOutUpRight, Square } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Tool, ToolContent, ToolHeader, ToolSection } from '@/components/ai/tool.solid.tsx'
import type { ToolState } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  actionRef,
  api,
  docRef,
  defineWebExtension,
  formatDuration,
  ROOT,
  switchConversation,
  useDocOf,
  useNow,
  type SolidEntryProps,
  type SolidToolProps,
} from '@/sdk/solid'
import { RESULT_KIND, RUNS_KIND } from './types.ts'
import type { Result, Run, RunState } from './types.ts'

const RunsDoc = docRef<{ runs: Run[] }>(RUNS_KIND)
/** `{ run }` → aborts a running run's task; its sandbox is deleted. */
const StopAction = actionRef<{ run: string }, { stopped: boolean }>('ephemeral', 'stop')

const toolState: Record<RunState, ToolState> = {
  running: 'running',
  done: 'done',
  failed: 'error',
  stopped: 'interrupted',
}

const chip =
  'flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 data-pending:opacity-40'

function useRun(id: () => string | undefined) {
  const runs = useDocOf(() => ROOT, RunsDoc)
  return createMemo(() => {
    const wanted = id()
    return wanted ? runs()?.runs.find((item) => item.id === wanted) : undefined
  })
}

function Elapsed(props: { run: Run }) {
  const now = useNow(1000, () => props.run.state === 'running')
  return <span>{formatDuration((props.run.endedAt ?? now()) - props.run.startedAt)}</span>
}

function Actions(props: { run: Run }) {
  return (
    <>
      <Show when={props.run.state === 'running' && props.run.child}>
        {(child) => (
          <Button
            aria-label={`Show conversation #${child()}`}
            class={chip}
            onClick={() => switchConversation(child() as never)}
            size={null}
            title={`Watch the agent in #${child()}`}
            type="button"
            variant={null}
          >
            <SquareArrowOutUpRight class="size-3" />
            open #{child()}
          </Button>
        )}
      </Show>
      <Show when={props.run.state === 'running'}>
        <Button
          aria-label={`Stop ephemeral run ${props.run.id}`}
          class={chip}
          data-agent-confirm="Stops the ephemeral run and deletes its sandbox; its answer is lost"
          disabled={props.run.stopping}
          onClick={() => api.action(StopAction, { run: props.run.id }, { conversationId: ROOT })}
          size={null}
          title="Stop this run"
          type="button"
          variant={null}
        >
          <Square class="size-3" />
          {props.run.stopping ? 'stopping' : 'stop'}
        </Button>
      </Show>
    </>
  )
}

export function EphemeralCall(props: SolidToolProps) {
  const id = () => (props.call.details as { run?: string } | undefined)?.run
  const run = useRun(id)
  return (
    <Show when={run()} fallback={props.core}>
      {(item) => (
        <Tool defaultOpen>
          <ToolHeader
            action={<Actions run={item()} />}
            aria-label={`Toggle ephemeral run ${item().id}`}
            icon={Box}
            meta={
              <>
                <span>{item().model ?? 'tiny'}</span>
                <Show when={item().inputs.length}>{(count) => <span>{count()} in</span>}</Show>
                <Show when={item().files?.length}>{(count) => <span>{count()} out</span>}</Show>
                <Elapsed run={item()} />
              </>
            }
            name="ephemeral"
            state={toolState[item().state]}
            title={item().task.split('\n')[0]}
          />
          <ToolContent>
            <ToolSection label="Task">
              <p class="line-clamp-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-foreground/90">{item().task}</p>
            </ToolSection>
            <Show when={item().inputs.length}>
              <ToolSection label="Inputs, read-only in /in">
                <For each={item().inputs}>{(input) => <p class="truncate text-foreground/80" title={input}>{input}</p>}</For>
              </ToolSection>
            </Show>
            <Show when={item().state === 'done' && item().report}>
              {(report) => (
                <ToolSection label="Answer">
                  <div class="relative max-h-56 overflow-hidden font-sans text-[13px] leading-relaxed">
                    <Markdown text={item().preview ?? ''} />
                    <div class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent" />
                  </div>
                  <div class="flex items-center gap-1.5 pt-1 font-sans text-[12px]">
                    <FileText class="size-3 text-brand" />
                    <Markdown text={`[Open the report](/.reports/${report()})`} />
                    <span class="text-muted-foreground">· run {item().id} · sandbox deleted</span>
                  </div>
                </ToolSection>
              )}
            </Show>
            <Show when={item().state !== 'done' && item().state !== 'running' && item().error}>
              {(error) => (
                <ToolSection label={item().state === 'stopped' ? 'Stopped' : 'Error'}>
                  <pre class={item().state === 'failed' ? 'whitespace-pre-wrap text-error' : 'whitespace-pre-wrap text-muted-foreground'}>{error()}</pre>
                </ToolSection>
              )}
            </Show>
          </ToolContent>
        </Tool>
      )}
    </Show>
  )
}

export function ResultInput(props: SolidEntryProps) {
  const data = () => props.entry.data as Result | undefined
  return (
    <Show when={data()}>
      {(result) => (
        <div class="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <Box class="size-3 shrink-0 text-brand" />
          <span class="shrink-0">
            ephemeral run {result().run} {result().state}
          </span>
          <Show when={result().report}>
            {(report) => (
              <span class="min-w-0 truncate">
                · <Markdown class="inline-block" text={`[${report()}](/.reports/${report()})`} />
              </span>
            )}
          </Show>
          <Show when={!result().report && result().error}>{(error) => <span class="min-w-0 truncate">· {error()}</span>}</Show>
        </div>
      )}
    </Show>
  )
}

export default defineWebExtension({
  tools: { ephemeral: EphemeralCall },
  entries: { [RESULT_KIND]: ResultInput },
})
