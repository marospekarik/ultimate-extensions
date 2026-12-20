/** @jsxImportSource @solidjs/web */
import { createEffect, createSignal, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { api, defineWebExtension, useAction, useDialog, usePageVisible } from '@/sdk/solid'
import { MAX, MIN, deviceClass, validSize } from './device.ts'
import { SetTextSizeAction, TextSizesAction } from './refs.ts'

const dialogId = 'text-size.dialog'
const KEY = 'ultimate.text-size'
const POLL_MS = 2000

const CSS = `
@media (pointer: coarse) and (width >= 45rem) { html { font-size: 18px } }
@media (pointer: coarse) and (width < 45rem) { html { font-size: 17px } }
@media (width >= 45rem) {
  [role='log'] .markdown:not(.group\\/tool .markdown) { max-width: 70ch }
}
`

const coarse = window.matchMedia('(pointer: coarse)')
const wide = window.matchMedia('(width >= 45rem)')
const currentDevice = () => deviceClass(coarse.matches, wide.matches)

const saved = () => {
  const value = Number(localStorage.getItem(KEY))
  return validSize(value) ? value : undefined
}

const COOKIE = 'ultimate.font-size'
const YEAR_S = 365 * 24 * 60 * 60
const DEFAULTS = { phone: 17, tablet: 18, desktop: undefined }

const apply = (size: number | undefined) => {
  if (size) document.documentElement.style.fontSize = `${size}px`
  else document.documentElement.style.removeProperty('font-size')
  const shown = size ?? DEFAULTS[currentDevice()]
  document.cookie = shown
    ? `${COOKIE}=${shown}; path=/; max-age=${YEAR_S}; samesite=lax`
    : `${COOKIE}=; path=/; max-age=0`
}

function TextSizeDialog() {
  const [open, setOpen] = useDialog(dialogId)
  const [size, setSize] = createSignal(saved())
  const shown = () => size() ?? Number.parseFloat(getComputedStyle(document.documentElement).fontSize)

  const visible = usePageVisible()
  const { data: remote } = useAction(TextSizesAction, null, {
    every: () => (visible() ? POLL_MS : undefined),
    focus: true,
    onError: () => {},
  })

  const sync = (value: number | undefined) => {
    if (value) localStorage.setItem(KEY, String(value))
    else localStorage.removeItem(KEY)
    apply(value)
    setSize(value)
  }

  const follow = () => {
    const sizes = remote()
    if (sizes) sync(sizes[currentDevice()] ?? undefined)
  }

  onSettled(() => {
    const style = document.createElement('style')
    style.textContent = CSS
    document.head.append(style)
    apply(saved())
    coarse.addEventListener('change', follow)
    wide.addEventListener('change', follow)
    return () => {
      style.remove()
      coarse.removeEventListener('change', follow)
      wide.removeEventListener('change', follow)
    }
  })

  createEffect(remote, follow)

  const choose = (value: number | undefined) => {
    sync(value)
    void api
      .action(SetTextSizeAction, { device: currentDevice(), size: value ?? null })
      .catch((error: unknown) => console.error('text-size: could not save', error))
  }

  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogContent class="gap-4 sm:max-w-sm">
        <DialogTitle>Text size</DialogTitle>
        <DialogDescription>
          Shared by every project, kept per device type. {size() ? `${size()}px` : 'Default for this screen.'}
        </DialogDescription>
        <Slider
          aria-label="Text size"
          class="w-full"
          max={MAX}
          min={MIN}
          step={1}
          bind={[shown, choose]}
        />
        <p class="rounded-md border p-3 text-[0.9375rem] leading-[1.6]">
          The quick brown fox jumps over the lazy dog. This is how chat text reads.
        </p>
        <Button variant="outline" disabled={!size()} onClick={() => choose(undefined)}>
          Reset to default
        </Button>
      </DialogContent>
    </Dialog>
  )
}

export default defineWebExtension({
  slots: { overlay: [TextSizeDialog] },
  commands: [
    { id: dialogId, title: 'Text size', group: 'Ultimate', run: (context) => context.open(dialogId) },
  ],
})
