/** @jsxImportSource @solidjs/web */
import type { ConversationId } from '@earendil-works/pi-durable'
import { Layers } from '@lucide/solid'
import { Show } from 'solid-js'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { ROOT, cn, useDocOf } from '@/sdk/solid'
import { PromptBar } from '@/../../extensions/automations/prompt-bar.solid.tsx'
import { PromptsDoc } from '@/../../extensions/automations/refs.ts'
import { ContextDoc } from '@/../../extensions/conversations/refs.ts'
import { StandingDoc } from '@/../../extensions/subagents/refs.ts'

const NUDGE = 'compaction-nudge'

function useNudge(conversation: () => ConversationId | undefined) {
  const prompts = useDocOf(conversation, PromptsDoc)
  const context = useDocOf(conversation, ContextDoc)
  const prompt = () => prompts()?.prompts.find((each) => each.id === NUDGE)
  const percent = () => Math.round(context()?.percent ?? 0)
  return { prompt, percent }
}

function Menu(props: { conversation: ConversationId; prompt: NonNullable<ReturnType<ReturnType<typeof useNudge>['prompt']>>; phone?: boolean }) {
  return (
    <PopoverContent
      align="start"
      class={cn(
        'w-96 max-w-[calc(100vw-1rem)] p-0 [&_[data-prompt-bar]]:border-0',
        props.phone && '[&_[data-prompt-bar]_button]:min-h-11 [&_[data-prompt-bar]_button]:min-w-11',
      )}
      side={props.phone ? 'bottom' : 'right'}
    >
      <PromptBar conversation={props.conversation} prompt={props.prompt} />
    </PopoverContent>
  )
}

export function SidebarLine(props: { conversation: ConversationId | undefined }) {
  const { prompt, percent } = useNudge(() => props.conversation)
  return (
    <Show when={props.conversation !== undefined && prompt()}>
      {(shown) => (
        <Popover>
          <PopoverTrigger
            aria-label={`@ultimate's context is at ${percent()}%: compact`}
            class="mx-2 flex w-[calc(100%-1rem)] items-center gap-1.5 rounded-md py-1.5 pr-2 pl-9 text-left outline-none hover:bg-sidebar-accent/50 focus-visible:ring-1 focus-visible:ring-ring data-open:bg-sidebar-accent"
            data-compact-chip="sidebar"
          >
            <Layers aria-hidden="true" class="size-3 shrink-0 text-warning" />
            <span class="min-w-0 flex-1 truncate font-mono text-[0.6563rem] text-warning">
              Context {percent()}% · compact
            </span>
            <span class="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-muted">
              <span class="block h-full bg-warning" style={{ width: `${Math.min(100, percent())}%` }} />
            </span>
          </PopoverTrigger>
          <Menu conversation={props.conversation!} prompt={shown()} />
        </Popover>
      )}
    </Show>
  )
}

export function PhoneChip() {
  const standing = useDocOf(() => ROOT, StandingDoc)
  const conversation = () => standing()?.ultimate
  const { prompt, percent } = useNudge(conversation)
  return (
    <Show when={conversation() !== undefined && prompt()}>
      {(shown) => (
        <Popover>
          <PopoverTrigger
            aria-label={`@ultimate's context is at ${percent()}%: compact`}
            class="flex h-full min-h-7 min-w-14 shrink-0 items-center justify-center gap-1 rounded-full px-2 font-mono text-warning outline-none focus-visible:ring-1 focus-visible:ring-ring lg:hidden"
            data-compact-chip="phone"
          >
            <span class="flex items-center gap-1 rounded-full bg-warning/15 px-1.5 py-0.5">
              <Layers aria-hidden="true" class="size-3" />
              {percent()}%
            </span>
          </PopoverTrigger>
          <Menu conversation={conversation()!} phone prompt={shown()} />
        </Popover>
      )}
    </Show>
  )
}
