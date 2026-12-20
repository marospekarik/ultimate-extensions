/** @jsxImportSource @solidjs/web */
import type { JSX } from '@solidjs/web'
import { defineWebExtension, definePoint, provide } from '@/sdk/solid'
import { PhoneChip, SidebarLine } from './chip.solid.tsx'

const UnderUltimate = definePoint<{ conversation: number | undefined }, JSX.Element>('sidebar.under-ultimate')

export default defineWebExtension({
  provides: [provide(UnderUltimate, SidebarLine)],
  slots: { 'statusline.right': [{ component: PhoneChip, order: -10, phone: true }] },
})
