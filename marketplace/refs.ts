/** Marketplace refs. Browser-safe. */
import { actionRef } from '@/sdk/solid'
import type { CatalogueEntry, CatalogueVersion } from './logic.ts'

export type Row = {
  entry: CatalogueEntry
  downloads: number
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
}
export type ViewOrSetup = View | { status: 'setup'; reason: string }

export type InstallResult = { status: 'done'; version: string } | { status: 'trust'; author: string }

export const ViewAction = actionRef<{ refresh?: boolean } | null, ViewOrSetup>('marketplace', 'view')
export const InstallAction = actionRef<{ id: string; trust?: boolean }, InstallResult>('marketplace', 'install')
export const UpdateAction = actionRef<{ id: string }, { version: string }>('marketplace', 'update')
export const UninstallAction = actionRef<{ id: string }, null>('marketplace', 'uninstall')
export const PinAction = actionRef<{ id: string; pinned: boolean }, null>('marketplace', 'pin')
