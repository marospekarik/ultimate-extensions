/** Marketplace refs. Browser-safe. */
import { actionRef } from '@/sdk/solid'
import type { Badge, Blocked, CatalogueEntry, CatalogueVersion, CompatState } from './logic.ts'

export type Row = {
  entry: CatalogueEntry
  downloads: number
  /** Distinct install ids from the install counter; null when the counter has none. */
  installs: number | null
  installs30d: number | null
  /** The block list matched this extension. */
  blocked: Blocked | null
  /** The compatibility label the list and the detail show. */
  badge: Badge
  /** The compatibility check's result, null before it checked this extension. */
  compat: { state: CompatState; redSince: string | null; issue: string | null; hidden: boolean; note: string } | null
  /** The version Install or Update would fetch; null when none fits this Ultimate. */
  offer: CatalogueVersion | null
  installed: { version: string; pinned: boolean; installedAt: string } | null
  /** An offer newer than the installed version, for an unpinned extension. */
  update: boolean
}

export type View = {
  status: 'ok'
  source: string
  fetchedAt: string
  /** The catalogue was not reachable now: this is the last good copy. */
  stale: string | null
  ultimate: string
  level: number
  rows: Row[]
  /** `marketplace.countInstalls`: true send, false never, null not asked yet. */
  countInstalls: boolean | null
}
export type ViewOrSetup = View | { status: 'setup'; reason: string }

export type InstallResult =
  | { status: 'done'; version: string }
  | { status: 'trust'; author: string }
  | { status: 'consent' }
  | { status: 'fork'; fork: string }
export type UpdateResult = { status: 'done'; version: string } | { status: 'consent' } | { status: 'fork'; fork: string }

export const ViewAction = actionRef<{ refresh?: boolean } | null, ViewOrSetup>('marketplace', 'view')
export const InstallAction = actionRef<{ id: string; trust?: boolean; count?: boolean; forkOk?: boolean }, InstallResult>('marketplace', 'install')
export const UpdateAction = actionRef<{ id: string; count?: boolean; forkOk?: boolean }, UpdateResult>('marketplace', 'update')
export const UninstallAction = actionRef<{ id: string }, null>('marketplace', 'uninstall')
export const PinAction = actionRef<{ id: string; pinned: boolean }, null>('marketplace', 'pin')
export const SetCountAction = actionRef<{ count: boolean }, null>('marketplace', 'setCount')
