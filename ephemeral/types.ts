export type RunState = 'running' | 'done' | 'failed' | 'stopped'

/** One sandboxed run started by the `ephemeral` tool. */
export type Run = {
  id: string
  /** The conversation that called the tool, and its call id. */
  conversation: number
  call: string
  task: string
  /** Input paths as the caller gave them, copied read-only into `/in`. */
  inputs: string[]
  /** The durable task that drives the run, for stopping it. */
  taskId?: number
  /** The run's own conversation, created empty and owned by its task. */
  child?: number
  model?: string
  startedAt: number
  state: RunState
  stopping?: true
  endedAt?: number
  /** The report's file name in the project's reports folder. */
  report?: string
  /** Files the agent left in `/out`, copied next to the report. */
  files?: string[]
  preview?: string
  error?: string
}

/** The input that tells the calling conversation a run ended. */
export type Result = { run: string; state: RunState; report?: string; error?: string }

export const RUNS_KIND = 'ephemeral.runs'
export const RESULT_KIND = 'ephemeral.result'
