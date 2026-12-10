/** Project rail: the running projects on this machine. Browser-safe. */
import { actionRef } from '@/sdk/solid'

/** Its keep-warm state, from that project's `keep-warm.state` action. */
export type RailWarm = {
  on: boolean
  /** @ultimate's latest request on its cache (ms); the cache is warm for an hour after it. */
  lastRequest?: number
  /** When the next ping is due (ms), while one will run. */
  nextAt?: number
  /** Why the last ping failed, while nothing renewed the cache since. */
  error?: string
}

export type RailProject = {
  name: string
  /** Project folder's basename: the key of its colour. */
  folder: string
  /** Two-letter tile label, unique among the list. */
  abbr: string
  current: boolean
  /** Loopback URL of its running instance. */
  url: string
  /** Machine it runs on: this machine's hostname, or the `remotes` key. */
  machine: string
  /** Name of its group in `project-rail.json`; 'Other' for a local project outside every group. Absent without groups. */
  group?: string
  /** The group's place in the config: groups keep this order. */
  groupIndex?: number
  /** Folder of the project this one sits under: same group, listed right after it, drawn indented. */
  parent?: string
  /** The group's hue; absent for 'Other'. */
  hue?: number
  /** The project's place in its group (0-3): lightness steps within the hue. */
  shade?: number
  /** Data URL of its icon from `icons` in `project-rail.json`; absent without one. */
  icon?: string
  /** It is the `home` project of `project-rail.json`: the Home icon opens it, and it gets no tile. */
  home?: boolean
  /** Its HTTPS port on the tailnet, when it has one. */
  tailnetPort?: number
  /** Machine hosting it, for a project that runs elsewhere; `url` is then its own address. */
  remote?: string
  /** Open questions waiting on the user; absent when its status could not be read. */
  waiting?: number
  /** When the newest of those questions was asked (ms); the badge fades once it is a day old. */
  waitingSince?: number
  /** Conversations working right now (its `status` action's `busy`); absent when its status could not be read. */
  busy?: number
  /** Its `pause.state` says it is paused: running work finishes, nothing new starts. */
  paused?: boolean
  /** Absent when its keep-warm state could not be read. */
  warm?: RailWarm
  /** Tokens in its @ultimate's context (`conversations.context`); absent when they could not be read. */
  tokens?: number
  /** Id of the oldest open question the user never opened in that project's Inbox; a tap on its tile opens it. */
  unseen?: number
  /** The user pressed Dream and fall asleep there: it falls asleep by itself once the dream is done. */
  armed?: boolean
  /** It fell asleep into this chapter since the user last opened it (`dream.chapters`' active, number). */
  fresh?: { chapter: string; number: number }
}

/** No arguments → every project with a running instance, current first. */
export const ProjectsAction = actionRef<null, RailProject[]>('project-rail', 'projects')

/**
 * The ⋯ menu's operations on a project's @ultimate: turn keep-warm on or off, compact then turn it off, start a
 * dream as its Dream button does (`dream.start`, so that @ultimate starts the dream branch), start one that falls
 * asleep by itself after it (`dream.start {sleep: true}`), or cancel that (`dream.disarm`).
 */
export type RailOp = 'warm-on' | 'warm-off' | 'compact-off' | 'dream' | 'dream-sleep' | 'disarm'

/** `{ url, op }`: run `op` on the project running at `url` on this machine. User-only. */
export const ManageAction = actionRef<{ url: string; op: RailOp }, null>('project-rail', 'manage')

/** `{ message }`: the user has the question `message` open in this project's Inbox. User-only. */
export const SeenAction = actionRef<{ message: number }, null>('project-rail', 'seen')
