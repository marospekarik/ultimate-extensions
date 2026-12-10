/** @jsxImportSource @solidjs/web */
import { RotateCw } from '@lucide/solid'
import { For } from 'solid-js'
import { defineWebExtension, type SolidEntryProps } from '@/sdk/solid'

type Row = { name: string; status: 'ok' | 'fallback' | 'failed'; reason?: string; error?: string; seconds?: number }

const tone = { ok: 'text-muted-foreground', fallback: 'text-foreground/80', failed: 'text-error' }

export function ResultInput(props: SolidEntryProps) {
  const rows = () => (props.entry.data as { rows?: Row[] } | undefined)?.rows ?? []
  return (
    <div class="flex min-w-0 flex-col gap-0.5 font-mono text-[11px] text-muted-foreground">
      <div class="flex items-center gap-1.5">
        <RotateCw class="size-3 shrink-0 text-brand" />
        <span>restarted {rows().length} projects, {rows().filter((row) => row.status === 'failed').length} failed</span>
      </div>
      <For each={rows()}>
        {(row) => (
          <span class={`min-w-0 truncate pl-4 ${tone[row.status]}`} title={row.error ?? row.reason}>
            {row.name} · {row.status}
            {row.seconds !== undefined ? ` · ${row.seconds} s` : ''}
            {row.reason ? ` · ${row.reason}` : ''}
            {row.error ? ` · ${row.error}` : ''}
          </span>
        )}
      </For>
    </div>
  )
}

export default defineWebExtension({ entries: { 'restart-projects.result': ResultInput } })
