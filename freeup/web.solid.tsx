/** @jsxImportSource @solidjs/web */
import { Eraser, LoaderCircle, TriangleAlert } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Checkbox } from '@/components/ui/checkbox.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, api, defineWebExtension, errorMessage } from '@/sdk/solid'
import { ListAction, StopAction } from './refs.ts'
import type { Listing, Outcome } from './refs.ts'

const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`
const size = (mb: number) => (mb >= 1024 ? gb(mb) : `${mb} MB`)
const [open, setOpen] = createSignal(false)

function Panel() {
  const [listing, setListing] = createSignal<Listing>()
  const [picked, setPicked] = createSignal<string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [outcome, setOutcome] = createSignal<Outcome>()
  const [error, setError] = createSignal<string>()
  const load = async () => {
    try {
      setListing(await api.action(ListAction, null, { conversationId: ROOT }))
      setError(undefined)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }
  void load()
  const items = () => listing()?.items ?? []
  const total = () => items().filter((item) => picked().includes(item.id)).reduce((sum, item) => sum + item.mb, 0)
  const toggle = (id: string, on: boolean) => setPicked((now) => (on ? [...now, id] : now.filter((each) => each !== id)))
  const stop = async () => {
    setBusy(true)
    setError(undefined)
    try {
      setOutcome(await api.action(StopAction, { ids: picked() }, { conversationId: ROOT }))
      setPicked([])
      await load()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  const failed = () => outcome()?.results.filter((result) => !result.ok) ?? []
  return (
    <div data-freeup-panel>
      <div class="border-b border-border/70 px-3 py-2 text-[11.5px]">
        <div class="section-label">Free up</div>
        <div class="text-muted-foreground">
          Safe to stop, each can start again.
          <Show when={listing()}> Available RAM: {gb(listing()!.availableMb)}.</Show>
        </div>
      </div>
      <Show when={listing()} fallback={<p class="px-3 py-3 text-[11.5px] text-muted-foreground">Looking…</p>}>
        <Show when={items().length} fallback={<p class="px-3 py-3 text-[11.5px] text-muted-foreground">Nothing safe to stop right now.</p>}>
          <ul class="max-h-[55vh] overflow-y-auto">
            <For each={items()} keyed={(item) => item.id}>
              {(item) => (
                <li class="border-b border-border/40 last:border-0" data-freeup-item={item().id}>
                  <label class="flex cursor-pointer items-start gap-2.5 px-3 py-2">
                    <span class="pt-0.5">
                      <Checkbox
                        aria-label={`Stop ${item().label}`}
                        bind={[() => picked().includes(item().id), (on) => toggle(item().id, on)]}
                        disabled={busy()}
                      />
                    </span>
                    <span class="min-w-0 flex-1 text-[12px]">
                      <span class="flex items-baseline gap-2">
                        <span class="min-w-0 truncate text-foreground/90">{item().label}</span>
                        <span class="ml-auto shrink-0 text-[11px] text-muted-foreground">{size(item().mb)}</span>
                      </span>
                      <span class="block text-[10.5px] break-all text-muted-foreground/70">Start again: {item().restart}</span>
                      <Show when={item().warning}>
                        <span class="flex items-center gap-1 text-[11px] text-warning">
                          <TriangleAlert class="size-3" />
                          {item().warning}
                        </span>
                      </Show>
                    </span>
                  </label>
                </li>
              )}
            </For>
          </ul>
          <div class="border-t border-border/70 p-2">
            <Button class="h-8 w-full font-sans text-[12px]" disabled={busy() || !picked().length} onClick={() => void stop()}>
              {busy() ? <LoaderCircle class="size-3 animate-spin" /> : null}
              Stop selected{picked().length ? ` (frees ≈ ${size(total())})` : ''}
            </Button>
          </div>
        </Show>
      </Show>
      <Show when={outcome()}>
        <p class="border-t border-border/70 px-3 py-2 text-[11.5px]" data-freeup-result>
          Available RAM: {gb(outcome()!.before)} → {gb(outcome()!.after)}
          <Show when={failed().length}>
            <span class="block text-error/85">Not stopped: {failed().map((result) => `${result.id} (${result.error})`).join(', ')}</span>
          </Show>
        </p>
      </Show>
      <Show when={error()}>
        <p class="px-3 py-2 text-[11px] break-words text-error/85">{error()}</p>
      </Show>
      <p class="border-t border-border/70 px-3 py-2 text-[10.5px] leading-snug text-muted-foreground/80">
        Never listed: the hub, this Ultimate host, landers, Honcho, ntfy, Proton Bridge, Radicale. A stopped Ultimate project
        unit stays stopped: a landing restarts only the projects that are running, so start it yourself with the command shown.
      </p>
    </div>
  )
}

function Chip() {
  return (
    <Popover onOpenChange={setOpen} open={open()}>
      <StatusPopoverTrigger aria-label="Free up resources" data-freeup title="Free up RAM: stop things that can start again">
        <Eraser class="size-3" />
        free up
      </StatusPopoverTrigger>
      <PopoverContent align="end" class="w-[26rem] max-w-[calc(100vw-1rem)] p-0 font-mono" side="top">
        <Show when={open()}>
          <Panel />
        </Show>
      </PopoverContent>
    </Popover>
  )
}

export default defineWebExtension({
  slots: { 'statusline.right': [{ component: Chip, order: -1 }] },
  commands: [
    {
      id: 'freeup.open',
      title: 'Free up resources',
      run: () => {
        setOpen(true)
      },
    },
  ],
})
