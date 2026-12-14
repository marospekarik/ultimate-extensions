/** @jsxImportSource @solidjs/web */
import { createMemo, For, onCleanup, onSettled, Show } from 'solid-js'
import {
  Contribution,
  ContributedIcon,
  cn,
  defineWebExtension,
  openPanel,
  runCommand,
  showSurface,
  useExtensions,
  useSurface,
  useViewport,
} from '@/sdk/solid'

const BAR = '2.75rem'
const DISTANCE = 56
const TYPING = 'textarea:focus, input:focus, [contenteditable]:focus'

const css = `
@media (max-width: 1023.98px) {
  [data-ui='titlebar'],
  [data-ui='conversation-header'] { display: none }
  .safe-area { padding-bottom: calc(env(safe-area-inset-bottom) + ${BAR}) }
}
@media (max-width: 1023.98px) and (pointer: coarse) {
  .safe-area:has(${TYPING}) { padding-bottom: 0 }
  body:has(${TYPING}) [data-ui='phone-bottom-bar'] { display: none }
}`

function Bar() {
  const extensions = useExtensions()
  const shown = useSurface()
  const surfaces = createMemo(() => {
    const byId = new Map<string, { id: string; title: string; icon: any; badge?: any; extension: string; version: any; order: number }>()
    for (const { name, extension, version } of extensions())
      for (const surface of extension?.surfaces ?? [])
        byId.set(surface.id, { ...surface, extension: name, version, order: surface.order ?? 0 })
    return [...byId.values()].toSorted(
      (a, b) =>
        Number(b.id === 'agent') - Number(a.id === 'agent') ||
        a.order - b.order ||
        a.title.localeCompare(b.title),
    )
  })
  return (
    <nav
      class="fixed inset-x-0 bottom-0 z-40 flex items-stretch overflow-x-auto border-t border-border/70 bg-sidebar pb-[env(safe-area-inset-bottom)] [scrollbar-width:none]"
      data-ui="phone-bottom-bar"
      style={{ height: `calc(${BAR} + env(safe-area-inset-bottom))` }}
    >
      <For each={surfaces()} keyed={(surface) => `${surface.extension}:${surface.id}`}>
        {(surface) => {
          const active = () => surface().id === shown()
          return (
            <button
              aria-current={active() ? 'page' : undefined}
              class={cn(
                'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-t-2 border-transparent px-0.5 font-mono text-[0.625rem] lowercase text-muted-foreground outline-none',
                active() && 'border-t-brand text-foreground',
              )}
              data-surface={surface().id}
              onClick={() => showSurface(surface().id)}
              type="button"
            >
              <span class="flex items-center gap-1">
                <ContributedIcon class="size-4" icon={surface().icon} />
                <Show when={surface().badge}>
                  {(badge) => (
                    <Contribution
                      fallback={() => null}
                      item={{ extension: surface().extension, version: surface().version, component: badge() }}
                      props={{}}
                    />
                  )}
                </Show>
              </span>
              {surface().title}
            </button>
          )
        }}
      </For>
    </nav>
  )
}

function PhoneBottomBar() {
  const viewport = useViewport()
  onSettled(() => {
    let from: { x: number; y: number } | undefined
    const start = (event: TouchEvent) => {
      const target = event.target
      const inBar = target instanceof Element && target.closest("[data-ui='phone-bottom-bar']")
      from = event.touches.length === 1 && (inBar || viewport() === 'tablet')
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : undefined
      if (from && !inBar) (from as any).sideways = true
    }
    const end = (event: TouchEvent) => {
      const origin = from as ({ x: number; y: number; sideways?: boolean }) | undefined
      from = undefined
      if (!origin || event.type === 'touchcancel') return
      const dx = event.changedTouches[0].clientX - origin.x
      const dy = event.changedTouches[0].clientY - origin.y
      if (-dy > DISTANCE && -dy > Math.abs(dx) * 1.5 && !origin.sideways) runCommand('ultimate.palette')
      else if (origin.sideways && Math.abs(dx) > DISTANCE * 1.5 && Math.abs(dx) > Math.abs(dy) * 1.5)
        dx > 0 ? runCommand('ultimate.sidebar') : openPanel()
    }
    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchend', end)
    document.addEventListener('touchcancel', end)
    onCleanup(() => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    })
  })
  return (
    <>
      <style>{css}</style>
      <Show when={viewport() !== 'desktop'}>
        <Bar />
      </Show>
    </>
  )
}

export default defineWebExtension({ slots: { overlay: [PhoneBottomBar] } })
