/** Types of the `acp` extension's API, copied so this extension type-checks alone. Keep in sync with acp/api.ts. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineApi } from '@/../../shared/extension-api.ts'

export type AcpStart = {
  cwd: string
  caller: ConversationId
  skipPermissions: boolean
  title?: string
  /** An `agy models` id, such as `gemini-4-neon-high`; the session keeps it, also after a reload. */
  model?: string
}
/** The ACP stop reason, streamed answer, optional error and total tokens reported for the turn. */
export type AcpTurnResult = {
  stopReason: string
  response: string
  error?: string
  tokens?: number
}

export type AcpService = {
  /** Start a session in `cwd` with `caller`'s tools and requested permission mode. `signal` can stop startup. */
  start(options: AcpStart, signal?: AbortSignal): Promise<ConversationId>
  /** Send `text` as the owning agent and wait for the result. `signal` can stop the active turn. */
  prompt(
    id: ConversationId,
    text: string,
    caller: ConversationId,
    signal?: AbortSignal,
  ): Promise<AcpTurnResult>
}

/** Token for the `acp` extension's service; `host.need` finds that extension at run time. */
export const AcpApi = defineApi<AcpService>()('acp')
