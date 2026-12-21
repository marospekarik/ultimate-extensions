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
const TOP = '1.75rem'
const DISTANCE = 56
const UP = 40
const TYPING = 'textarea:focus, input:focus, [contenteditable]:focus'
const RETURN = '400ms'

const css = `
@media (max-width: 1023.98px) {
  [data-ui='titlebar'],
  [data-ui='conversation-header'] { display: none }
  .fixed.inset-0.z-40:has(> aside) { z-index: 50 }
  .safe-area { padding-top: calc(env(safe-area-inset-top) + ${TOP}); padding-bottom: calc(env(safe-area-inset-bottom) + ${BAR}) }
  [data-ui='status-line'] {
    position: fixed; inset: 0 0 auto 0; z-index: 40; box-sizing: content-box;
    height: ${TOP}; margin: 0; padding-top: env(safe-area-inset-top); padding-bottom: 0;
    border-top-width: 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
}
@media (max-width: 1023.98px) and (pointer: coarse) {
  .safe-area { transition: padding-bottom 0s ${RETURN} }
  [data-ui='phone-bottom-bar'] { transition: visibility 0s ${RETURN} }
  .safe-area:has(${TYPING}) { padding-bottom: 0; transition: none }
  body:has(${TYPING}) [data-ui='phone-bottom-bar'] { visibility: hidden; transition: none }
}`

function Bar() {
  const extensions = useExtensions()
  const shown = useSurface()
  const surfaces = createMemo(() => {
    const byId = new Map<string, { id: string; title: string; icon: any; badge?: any; extension: string; version: any; order: number }>()
    for (const { name, extension, version } of extensions())
      for (const surface of extension?.surfaces ?? [])
        if (surface.id !== 'system')
        byId.set(surface.id, { ...surface, extension: name, version, order: surface.order ?? 0 })
    return [...byId.values()].toSorted(
      (a, b) =>
        Number(b.id === 'agent') - Number(a.id === 'agent') ||
        a.order - b.order ||
        a.title.localeCompare(b.title),
    )
  })
  let barFrom: { x: number; y: number } | undefined
  const barStart = (event: TouchEvent) => {
    barFrom = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : undefined
  }
  const barMove = (event: TouchEvent) => {
    if (!barFrom) return
    const dx = event.touches[0].clientX - barFrom.x
    const dy = event.touches[0].clientY - barFrom.y
    if (-dy < UP || Math.abs(dx) > -dy / 2) return
    barFrom = undefined
    runCommand('ultimate.palette')
  }
  return (
    <nav
      class="fixed inset-x-0 bottom-0 z-40 flex items-stretch overflow-x-auto border-t border-border/70 bg-sidebar pb-[env(safe-area-inset-bottom)] [scrollbar-width:none]"
      data-ui="phone-bottom-bar"
      onTouchMove={barMove}
      onTouchStart={barStart}
      style={{ 'touch-action': 'none', height: `calc(${BAR} + env(safe-area-inset-bottom))` }}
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
      <button
        aria-label="Commands"
        class="flex w-11 shrink-0 items-center justify-center border-t-2 border-transparent font-mono text-base text-muted-foreground outline-none"
        data-ui="phone-commands"
        onClick={() => runCommand('ultimate.palette')}
        type="button"
      >
        ⌘
      </button>
    </nav>
  )
}

function PhoneBottomBar() {
  const viewport = useViewport()
  onSettled(() => {
    let from: { x: number; y: number } | undefined
    const start = (event: TouchEvent) => {
      from =
        event.touches.length === 1 && viewport() === 'tablet' && !document.querySelector('[data-docs-drawer]')
          ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
          : undefined
    }
    const end = (event: TouchEvent) => {
      const origin = from
      from = undefined
      if (!origin || event.type === 'touchcancel') return
      const dx = event.changedTouches[0].clientX - origin.x
      const dy = event.changedTouches[0].clientY - origin.y
      if (Math.abs(dx) > DISTANCE * 1.5 && Math.abs(dx) > Math.abs(dy) * 1.5)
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
