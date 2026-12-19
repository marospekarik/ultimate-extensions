/** The circle's contract with its browser facet: browser-safe. */
import { defineEvent } from '@/../../shared/events.ts'

/** The relay brought new records, or the connection changed: the browser reads the view again. */
export const CircleChanged = defineEvent<{ group: string; records: number }>('circle.changed')
