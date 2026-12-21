/** Project rail: the running projects on this machine. Browser-safe. */
import { actionRef } from '@/sdk/solid'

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
  /** Tokens in its @ultimate's context (`conversations.context`); absent when they could not be read. */
  tokens?: number
  /** When @ultimate last got an answer (ms, `conversations.context`' `at`); its prompt cache is warm for an hour after it. */
  contextAt?: number
  /** Project folder, for a local project the rail can stop or start. */
  root?: string
  /** It runs in its own `ultimate@` unit, so the rail offers Stop. */
  unit?: boolean
  /** Its server is stopped: it shows only in All projects, with Start. `url` is then only a key. */
  stopped?: boolean
  /** Its folder is in `projectRail.hidden`: it shows only in All projects. */
  hidden?: boolean
  /** The hub's catch-up brief while it is unread (only on the `hub` tile): new facts since `since` (ms). */
  brief?: { since: number; count: number }
  /** Id of the oldest open question the user never opened in that project's Inbox; a tap on its tile opens it. */
  unseen?: number
}

/** No arguments → every project with a running instance, current first. */
export const ProjectsAction = actionRef<null, RailProject[]>('project-rail', 'projects')

/** `{ message }`: the user has the question `message` open in this project's Inbox. User-only. */
export const SeenAction = actionRef<{ message: number }, null>('project-rail', 'seen')

/** `{ folder, hidden }`: hides the project from the rail or shows it again. */
export const HideAction = actionRef<{ folder: string; hidden: boolean }, null>('project-rail', 'hide')

/** `{ root }`: what a Stop would end: busy conversations, and whether its lander is landing. */
export const StopCheckAction = actionRef<{ root: string }, { busy: number; landing: boolean }>(
  'project-rail',
  'stopCheck',
)

/** `{ root, run }`: starts (enable --now) or stops (disable --now) the project's unit. User-only. */
export const ServerAction = actionRef<{ root: string; run: boolean }, null>('project-rail', 'server')
