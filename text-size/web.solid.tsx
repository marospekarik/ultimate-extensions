/** @jsxImportSource @solidjs/web */
import { createSignal, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { defineWebExtension, useDialog } from '@/sdk/solid'

const dialogId = 'text-size.dialog'
const KEY = 'ultimate.text-size'
const MIN = 14
const MAX = 22

const CSS = `
@media (pointer: coarse) and (width >= 45rem) { html { font-size: 18px } }
@media (pointer: coarse) and (width < 45rem) { html { font-size: 17px } }
@media (width >= 45rem) {
  [role='log'] .markdown:not(.group\\/tool .markdown) { max-width: 70ch }
}
`

const saved = () => {
  const value = Number(localStorage.getItem(KEY))
  return value >= MIN && value <= MAX ? value : undefined
}

const apply = (size: number | undefined) => {
  if (size) document.documentElement.style.fontSize = `${size}px`
  else document.documentElement.style.removeProperty('font-size')
}

function TextSizeDialog() {
  const [open, setOpen] = useDialog(dialogId)
  const [size, setSize] = createSignal(saved())
  const shown = () => size() ?? Number.parseFloat(getComputedStyle(document.documentElement).fontSize)

  onSettled(() => {
    const style = document.createElement('style')
    style.textContent = CSS
    document.head.append(style)
    apply(saved())
    return () => style.remove()
  })

  const choose = (value: number | undefined) => {
    if (value) localStorage.setItem(KEY, String(value))
    else localStorage.removeItem(KEY)
    apply(value)
    setSize(value)
  }

  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogContent class="gap-4 sm:max-w-sm">
        <DialogTitle>Text size</DialogTitle>
        <DialogDescription>
          Saved on this device only. {size() ? `${size()}px` : 'Default for this screen.'}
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
