/** Circle for other extensions: the team brief of this project's circle, built from the log and the members' statuses. */
import { defineApi } from '@/../../shared/extension-api.ts'
import type { Team } from './records.ts'

export type CircleService = {
  /** The team brief: what waits on me, on whom, what landed and was decided; undefined before this machine joined. */
  team(): Promise<Team | undefined>
}
/** The circle; `want` it, since circle is an optional extension. Over HTTP, the same data is the `circle/team` action. */
export const CircleApi = defineApi<CircleService>()('circle')
export type { Team, TeamRow } from './records.ts'
