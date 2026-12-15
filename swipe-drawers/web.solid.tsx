/** @jsxImportSource @solidjs/web */
import { onCleanup, onSettled } from 'solid-js'
import { defineWebExtension, openPanel, runCommand, useRegionOpen, useViewport } from '@/sdk/solid'

const LOCK_DISTANCE = 10
const LOCK_RATIO = 1.5
const OPEN_DISTANCE = 64
const FLING_SPEED = 0.4
const SKIPPED =
  'textarea, input, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [popover]'

function canScrollSideways(from: EventTarget | null, toward: 1 | -1) {
  for (let node = from as Element | null; node instanceof HTMLElement; node = node.parentElement) {
    const { overflowX } = getComputedStyle(node)
    if (overflowX !== 'auto' && overflowX !== 'scroll') continue
    if (node.scrollWidth <= node.clientWidth + 1) continue
    const room = toward > 0 ? node.scrollLeft : node.scrollWidth - node.clientWidth - node.scrollLeft
    if (room > 1) return true
  }
  return false
}

function SwipeDrawers() {
  const viewport = useViewport()
  const sidebar = useRegionOpen('sidebar')
  const panels = useRegionOpen('panels')

  onSettled(() => {
    let touch: { x: number; y: number; origin: EventTarget | null; at: number } | undefined

    const start = (event: TouchEvent) => {
      touch = undefined
      if (document.querySelector('[data-docs-drawer]') || viewport() !== 'phone' || sidebar() || panels() || event.touches.length !== 1) return
      const origin = event.target
      if (origin instanceof Element && origin.closest(SKIPPED)) return
      if (getSelection()?.toString()) return
      const { clientX: x, clientY: y } = event.touches[0]
      touch = { x, y, origin, at: event.timeStamp }
    }
    const move = (event: TouchEvent) => {
      const from = touch
      if (!from) return
      const dx = event.touches[0].clientX - from.x
      const dy = event.touches[0].clientY - from.y
      if (Math.abs(dy) > LOCK_DISTANCE && Math.abs(dy) * LOCK_RATIO >= Math.abs(dx)) touch = undefined
      else if (Math.abs(dx) > LOCK_DISTANCE && Math.abs(dx) > Math.abs(dy) * LOCK_RATIO) {
        if (canScrollSideways(from.origin, dx > 0 ? 1 : -1)) touch = undefined
        else if (event.cancelable) event.preventDefault()
      }
    }
    const end = (event: TouchEvent) => {
      const from = touch
      touch = undefined
      if (!from || event.type === 'touchcancel') return
      const dx = (event.changedTouches[0]?.clientX ?? from.x) - from.x
      const dy = (event.changedTouches[0]?.clientY ?? from.y) - from.y
      if (Math.abs(dx) <= LOCK_DISTANCE || Math.abs(dx) <= Math.abs(dy) * LOCK_RATIO) return
      const speed = Math.abs(dx) / Math.max(1, event.timeStamp - from.at)
      if (Math.abs(dx) < OPEN_DISTANCE && speed <= FLING_SPEED) return
      if (dx > 0) runCommand('ultimate.sidebar')
      else openPanel()
    }

    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: false })
    document.addEventListener('touchend', end)
    document.addEventListener('touchcancel', end)
    onCleanup(() => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    })
  })
  return null
}

export default defineWebExtension({ slots: { overlay: [SwipeDrawers] } })
