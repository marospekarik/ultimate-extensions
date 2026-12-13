/** Talk: real-time voice in front of @ultimate on Gemini 4 Live. Browser-safe. */
import { actionRef } from '@/sdk/solid'

/** What the page needs to open one Live session: `token` is a one-use ephemeral token, `setup` is the setup message locked into it. */
export type TalkToken = { token: string; setup: Record<string, unknown> }

/** null → a fresh ephemeral token. Fails with a message the page shows as is (missing key, rate limit). */
export const TokenAction = actionRef<null, TalkToken>('talk', 'token')
/** null → whether `GEMINI_API_KEY` is set (⌘K → Secrets). */

/** null → the phone widget's cross-project summary: what waits on the user, busy branches, the last landing, plan usage. */
export const SummaryAction = actionRef<null, Record<string, unknown>>('phone-widget', 'summary')
