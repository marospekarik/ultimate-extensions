/** Atlas: the project's code map and quick answers about a box. Browser-safe. */
import { actionRef } from '@/sdk/solid'

export type AtlasMap =
  /** No `.atlas/atlas.html` yet; `model` says whether a `model.json` waits for a build. */
  | { status: 'none'; model: boolean }
  /** `page`: the viewer with the map, for a sandboxed frame. `newCommits`: commits since the map's newest one. */
  | { status: 'ok'; name: string; builtAt: number; newCommits?: number; page: string }

export const MapAction = actionRef<null, AtlasMap>('atlas', 'map')
export const FileAction = actionRef<{ name: 'source' | 'diffs' }, unknown>('atlas', 'file')
export const AskAction = actionRef<{ messages: unknown }, { text: string }>('atlas', 'ask')
export const RebuildAction = actionRef<null, { summary: string }>('atlas', 'rebuild')
export const BuiltAction = actionRef<null, boolean>('atlas', 'built')
