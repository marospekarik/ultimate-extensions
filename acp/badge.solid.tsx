import { Show } from 'solid-js'
import type { Component } from 'solid-js'
import { Dynamic } from '@solidjs/web'
import { familyColor } from '@/../../lib/families.shared.ts'

export function SpeakerBadge(props: {
  name: string
  title: string
  icon?: Component<{ class?: string }>
  role?: string
}) {
  const color = () => familyColor(undefined)
  return (
    <span class="flex min-w-0 items-center gap-2" data-speaker={props.name}>
      <span
        aria-hidden="true"
        class="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] font-sans text-[9.5px] leading-none font-semibold ring-1 ring-inset"
        style={{
          color: color(),
          'background-color': `color-mix(in srgb, ${color()} 12%, transparent)`,
          '--tw-ring-color': `color-mix(in srgb, ${color()} 25%, transparent)`,
        }}
      >
        <Show when={props.icon} fallback={props.title.charAt(0)}>
          {(icon) => <Dynamic class="size-3" component={icon()} />}
        </Show>
      </span>
      <span
        class="font-sans text-[13px] font-semibold tracking-[-0.005em] min-w-0 truncate"
        style={{ color: color() }}
      >
        {props.title}
      </span>
      <Show when={props.role}>
        {(label) => (
          <span class="min-w-0 truncate text-muted-foreground/70" title={label()}>
            {label()}
          </span>
        )}
      </Show>
    </span>
  )
}
