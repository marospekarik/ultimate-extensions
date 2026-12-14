/** Free up in the browser: what is safe to stop and the stop button. Browser-safe. */
import { actionRef } from '@/sdk/solid'

export type Item = {
  id: string
  label: string
  mb: number
  /** The command that starts it again. */
  restart: string
  /** Why stopping it needs care, e.g. that project's lander is running. */
  warning?: string
}
export type Listing = { items: Item[]; availableMb: number }
export type Outcome = { before: number; after: number; results: { id: string; ok: boolean; error?: string }[] }

/** No arguments → the stoppable items now, with the RAM available. */
export const ListAction = actionRef<null, Listing>('freeup', 'list')
/** `{ ids }` → stops the ids still on a fresh list and not on the never-list; reports RAM before and after. */
export const StopAction = actionRef<{ ids: string[] }, Outcome>('freeup', 'stop')
