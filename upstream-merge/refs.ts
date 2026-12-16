/** Upstream merge in the browser: the state the chip shows and the button's action. Browser-safe. */
import { actionRef } from '@/../../shared/extension-api.ts'
import type { ConversationId } from '@earendil-works/pi-durable'

/** One press of Merge now: merged with no agent (`merging` → `queued` → `landed` or `failed`), or handed to @ultimate. */
export type Run = {
  /** `<head>..<remote>` when pressed. */
  range: string
  commits: number
  at: number
  state: 'merging' | 'queued' | 'landed' | 'failed' | 'handed'
  /** The merge branch, or @ultimate's conversation when handed over. */
  conversation: ConversationId
  /** Why it went to @ultimate. */
  reasons?: string[]
  /** The landed sha, or the lander's reason for a failure. */
  sha?: string
  reason?: string
  /** Landed after the branch's model fixed a failed check. */
  fixed?: true
}

export type MergeState = {
  /** Absent outside the Ultimate clone: the chip shows nothing. */
  branch?: string
  behind: number
  ahead: number
  /** The newest upstream commits the branch lacks, at most 5. */
  commits: { sha: string; subject: string }[]
  /** Why Merge now would go to @ultimate, from local refs; empty when it merges with no agent. */
  reasons: string[]
  /** Why Merge now refuses now (a merge branch running, a submission queued). */
  refused?: string
  /** The latest press. */
  run?: Run
}

/** No arguments → the state from local refs; never fetches. */
export const StateAction = actionRef<null, MergeState>('upstream-merge', 'state')
/** The user's alone: fetch, then merge with no agent or hand the range to @ultimate; returns the run it started. */
export const MergeAction = actionRef<null, Run>('upstream-merge', 'merge')

export const NOTE_KIND = 'upstream-merge.note'
export const STARTED_KIND = 'upstream-merge.started'
