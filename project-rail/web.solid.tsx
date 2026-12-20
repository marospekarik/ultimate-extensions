/** @jsxImportSource @solidjs/web */
import {
  ArrowUpRightIcon,
  ArrowDownUpIcon,
  EllipsisIcon,
  FlameIcon,
  HouseIcon,
  LayoutListIcon,
  XIcon,
} from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import {
  api,
  cn,
  defineWebExtension,
  errorMessage,
  holdEscape,
  ROOT,
  useAction,
  notify,
  useNow,
  useRegionOpen,
  useSurface,
  useUiState,
  useViewport,
} from '@/sdk/solid'
import { MenuContextTrigger } from '@ui-sdk/solid/menu'
import type { JSX } from '@solidjs/web'
import { Footer } from './footer.solid.tsx'
import { HideAction, ProjectsAction, SeenAction, ServerAction, StopCheckAction } from './refs.ts'
import type { RailProject } from './refs.ts'

/** Lightness and chroma steps inside a group's hue: a project's shade is its place in the group. */
const LIGHT = [0.9, 0.85, 0.8, 0.75]
const DARK = [0.36, 0.42, 0.48, 0.54]
const CHROMA = [0.06, 0.08, 0.1, 0.12]

/** The project's icon inside its chip, else (or when the image fails) its letters. */
function Face(props: { project: RailProject; class?: string }) {
  const [failed, setFailed] = createSignal<string>()
  return (
    <Show
      when={props.project.icon && failed() !== props.project.icon}
      fallback={
        <span
          class={cn('relative font-semibold text-neutral-900 dark:text-neutral-50', props.class)}
        >
          {props.project.abbr}
        </span>
      }
    >
      <img
        alt=""
        class="relative size-full rounded-md object-contain"
        onError={() => setFailed(props.project.icon)}
        src={props.project.icon}
      />
    </Show>
  )
}

function Tint(props: { project: RailProject; current: boolean; class?: string }) {
  const shade = () => props.project.shade
  const at = (steps: number[], fallback: number) =>
    shade() === undefined ? fallback : steps[shade()!]
  return (
    <span
      aria-hidden="true"
      class={cn(
        'absolute inset-0 bg-[oklch(var(--ll)_var(--c)_var(--h))] dark:bg-[oklch(var(--ld)_var(--c)_var(--h))]',
        props.current ? 'ring-2 ring-foreground/70' : 'opacity-80',
        props.class,
      )}
      data-project-hue={props.project.hue}
      style={{
        '--h': `${props.project.hue ?? 0}`,
        '--ll': `${at(LIGHT, 0.88)}`,
        '--ld': `${at(DARK, 0.42)}`,
        '--c': `${at(CHROMA, 0.07)}`,
      }}
    />
  )
}

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/

/**
 * A project on another machine opens in a new tab: its host has no rail, and Ultimate refuses to be framed by another
 * site (`admit` answers 403 to an iframe load), so this tab keeps the rail.
 */
const target = (project: RailProject) => (project.remote ? '_blank' : undefined)
const rel = (project: RailProject) => (project.remote ? 'noopener noreferrer' : undefined)

/** Claude's long prompt cache lives an hour from @ultimate's last answer. */
const TTL = 60 * 60_000

/** Where a tile leads: the tailnet port when this page was opened over the tailnet, else the loopback URL. */
function href(project: RailProject, inbox = true) {
  if (project.remote) return project.url
  if (project.current) return '/'
  const query = inbox && project.unseen !== undefined ? `?inbox=${project.unseen}` : ''
  if (!local.test(location.hostname) && project.tailnetPort)
    return `https://${location.hostname}:${project.tailnetPort}/${query}`
  return `${project.url}${query}`
}

/** How long a repeat tap on the tile being opened is ignored; after that it navigates again (a stopped load). */
const REPEAT_IGNORED_MS = 15_000

const [leaving, setLeaving] = createSignal<{ url: string; at: number }>()

/**
 * The tile tapped last: it pulses until the next page replaces this one, and a repeat tap does not restart the load.
 * Coming back through the back/forward cache clears it.
 */
function useLeaving() {
  const listeners = new AbortController()
  addEventListener('pageshow', () => setLeaving(undefined), {
    signal: listeners.signal,
  })
  onCleanup(() => listeners.abort())
  return {
    is: (project: RailProject) => leaving()?.url === project.url,
    open: (project: RailProject) => (event: MouseEvent) => {
      if (project.remote || project.current) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return
      const last = leaving()
      if (last?.url === project.url && Date.now() - last.at < REPEAT_IGNORED_MS)
        return event.preventDefault()
      setLeaving({ url: project.url, at: Date.now() })
    },
  }
}

const SORT_KEY = 'project-rail.sort-by-pending'
const [sortOn, setSortOn] = createSignal(localStorage.getItem(SORT_KEY) !== 'off')
function toggleSort() {
  const next = !sortOn()
  localStorage.setItem(SORT_KEY, next ? 'on' : 'off')
  setSortOn(next)
}

const isWarm = (project: RailProject) => (isCacheWarm(project, Date.now()) ? 1 : 0)

/** A parent with its children is one unit, ranked by the parent, so the sort never lifts a child above it. */
function unitsByPending(group: RailProject[]) {
  const units = group
    .filter((project) => !project.parent)
    .map((root) => [root, ...group.filter((project) => project.parent === root.folder)])
  return units.toSorted(
    ([a], [b]) => (b.waiting ?? 0) - (a.waiting ?? 0) || isWarm(b) - isWarm(a),
  )
}

/** Within each block (a group, or a machine's ungrouped tiles): most open questions first, then warm projects, then the name order. */
function sortedByPending(projects: RailProject[]) {
  return blocks(projects).flatMap(([, group]) =>
    sortOn() ? unitsByPending(group).flat() : group,
  )
}

function SortToggle(props: { class?: string }) {
  return (
    <button
      aria-label={sortOn() ? 'Auto-sort on' : 'Auto-sort off'}
      aria-pressed={sortOn() ? 'true' : 'false'}
      class={cn(
        'size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        props.class,
      )}
      onClick={toggleSort}
      title={sortOn() ? 'Auto-sort on: waiting, then warm projects first' : 'Auto-sort off'}
      type="button"
    >
      <ArrowDownUpIcon class={cn('size-4', !sortOn() && 'opacity-40')} />
    </button>
  )
}

/** How long after the last touch on the rail the order stays put. */
const HOLD_MS = 2000
/** How long a rising tile's badge pulses before the move. */
const PULSE_MS = 500
const MOVE_MS = 300

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The rail's order: tiles with more waiting questions rise. A change waits while the pointer is over the rail or
 * within HOLD_MS of a tap or scroll there, so no tile jumps under the finger; rising tiles pulse their badge, then
 * every tile slides to its place (FLIP).
 */
function useOrder(projects: () => RailProject[]) {
  const [applied, setApplied] = createSignal<string[]>([])
  const [rising, setRising] = createSignal<string[]>([])
  const [release, setRelease] = createSignal(0)
  let over = false
  let touchedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let moving: ReturnType<typeof setTimeout> | undefined
  const held = () => over || Date.now() - touchedAt < HOLD_MS
  const settle = () => {
    clearTimeout(timer)
    if (over) return
    timer = setTimeout(
      () => setRelease((n) => n + 1),
      Math.max(0, touchedAt + HOLD_MS - Date.now()) + 20,
    )
  }
  onCleanup(() => {
    clearTimeout(timer)
    clearTimeout(moving)
  })
  const target = createMemo(() => sortedByPending(projects()).map((project) => project.url))
  const move = (next: string[]) => {
    const before = applied()
    const up = next.filter((url, i) => before.indexOf(url) > i)
    const shift = () => {
      const rects = new Map(
        [...document.querySelectorAll<HTMLElement>('[data-rail-url]')].map((el) => [
          el.dataset.railUrl!,
          el.getBoundingClientRect(),
        ]),
      )
      setApplied(next)
      setRising([])
      requestAnimationFrame(() => {
        for (const el of document.querySelectorAll<HTMLElement>('[data-rail-url]')) {
          const was = rects.get(el.dataset.railUrl!)
          const dy = was ? was.top - el.getBoundingClientRect().top : 0
          if (dy)
            el.animate(
              { transform: [`translateY(${dy}px)`, 'translateY(0)'] },
              { duration: MOVE_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
            )
        }
      })
    }
    if (reduced() || !up.length) return shift()
    setRising(up)
    moving = setTimeout(shift, PULSE_MS)
  }
  createEffect(
    () => [target(), release()] as const,
    ([next]) => {
      const now = applied()
      if (next.join() === now.join() || rising().length) return
      const same = next.length === now.length && next.every((url) => now.includes(url))
      if (!same || !sortOn()) setApplied(next)
      else if (!held()) move(next)
    },
  )
  const ordered = createMemo(() => {
    const order = applied()
    const list = projects()
    const rank = (url: string) => order.indexOf(url)
    const known = list.filter((project) => rank(project.url) >= 0)
    return blocks(
      list.length === known.length
        ? known.toSorted((a, b) => rank(a.url) - rank(b.url))
        : sortedByPending(list),
    )
  })
  return {
    groups: ordered,
    rising: (project: RailProject) => rising().includes(project.url),
    handlers: {
      onPointerEnter: () => {
        over = true
        clearTimeout(timer)
      },
      onPointerLeave: () => {
        over = false
        touchedAt = Date.now()
        settle()
      },
      onPointerDown: () => {
        touchedAt = Date.now()
      },
      onScroll: () => {
        touchedAt = Date.now()
      },
    },
  }
}

/** The question open in this project's Inbox counts as seen, so the rail stops sending the user to it. */
function useMarkSeen() {
  const surface = useSurface()
  const [selected] = useUiState<{ key?: string } | null>('ext.board.selected', null)
  createEffect(
    () => (surface() === 'board' ? /^message:(\d+)$/.exec(selected()?.key ?? '')?.[1] : undefined),
    (id) => {
      if (id) api.action(SeenAction, { message: Number(id) }).catch(() => {})
    },
  )
}

/** Roots whose server the user just started or stopped, until the projects list shows it done. */
const [pending, setPending] = createSignal<Record<string, 'starting' | 'stopping'>>({})
/** The project whose Stop waits on the confirm. */
const [stopping, setStopping] = createSignal<RailProject>()
let refetchProjects: () => Promise<unknown> = async () => undefined

function useProjects() {
  const { data, refetch } = useAction(ProjectsAction, null, {
    conversation: ROOT,
    every: () => (Object.keys(pending()).length ? 3000 : 15_000),
    onError: () => {},
  })
  createEffect(data, (list) => {
    const open = Object.entries(pending()).filter(
      ([root, kind]) => !list?.some((p) => p.root === root && !p.stopped === (kind === 'starting')),
    )
    if (open.length !== Object.keys(pending()).length) setPending(Object.fromEntries(open))
  })
  refetchProjects = refetch
  return { projects: () => data() ?? [] }
}

async function control(run: () => Promise<unknown>, root?: string) {
  try {
    await run()
    await refetchProjects()
  } catch (failure) {
    if (root) setPending(({ [root]: _, ...rest }) => rest)
    notify({ level: 'error', message: errorMessage(failure) })
  }
}

const setHidden = (project: RailProject, hidden: boolean) =>
  void control(() => api.action(HideAction, { folder: project.folder, hidden }))

function startServer(project: RailProject) {
  const root = project.root!
  setPending((now) => ({ ...now, [root]: 'starting' }))
  void control(() => api.action(ServerAction, { root, run: true }), root)
}

/**
 * The menu of a local project: hide or show it, stop or start its server. A long press or right-click on `children`
 * opens it, and so does the ⋯ button when `button` gives its classes.
 */
function ProjectMenu(props: { project: RailProject; button?: string; children: JSX.Element }) {
  const project = () => props.project
  const act = (value: string) => {
    if (value === 'hide') setHidden(project(), !project().hidden)
    if (value === 'start') startServer(project())
    if (value === 'stop') setStopping(project())
  }
  return (
    <Show
      fallback={props.children}
      when={!project().remote && !project().current && project().root}
    >
      <DropdownMenu modal={false} onAction={act}>
        <MenuContextTrigger class="contents [&_a]:select-none [&_a]:[-webkit-touch-callout:none]">{props.children}</MenuContextTrigger>
        <Show when={props.button}>
          <DropdownMenuTrigger
            aria-label={`Actions for ${project().name}`}
            class={cn(
              'size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-open:grid data-open:text-foreground',
              props.button,
            )}
          >
            <EllipsisIcon class="size-4" />
          </DropdownMenuTrigger>
        </Show>
        <DropdownMenuContent align="start" class="z-[70] w-44">
          <DropdownMenuItem class="text-[0.7813rem]" value="hide">
            {project().hidden ? 'Show in rail' : 'Hide from rail'}
          </DropdownMenuItem>
          <Show when={project().stopped}>
            <DropdownMenuItem class="text-[0.7813rem]" value="start">
              Start server
            </DropdownMenuItem>
          </Show>
          <Show when={project().unit}>
            <DropdownMenuItem
              class="text-[0.7813rem]"
              confirm={`Opens the confirm to stop the ${project().name} server`}
              value="stop"
              variant="destructive"
            >
              Stop server…
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  )
}

/** Stop asks once: it names the busy conversations it ends, and waits while the lander is landing. */
function StopConfirm(props: { project: RailProject }) {
  const check = useAction(StopCheckAction, { root: props.project.root! }, {
    conversation: ROOT,
    onError: () => {},
  })
  const fresh = () => check.data()
  const busy = () => fresh()?.busy ?? 0
  const landing = () => !!fresh()?.landing
  const stop = () => {
    const root = props.project.root!
    setStopping(undefined)
    setPending((now) => ({ ...now, [root]: 'stopping' }))
    void control(() => api.action(ServerAction, { root, run: false }), root)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && setStopping(undefined)}>
      <DialogContent backdropClass="z-[70]" class="z-[70] sm:max-w-sm">
        <DialogHeader>
          <DialogTitle class="text-[15px]">Stop {props.project.name}?</DialogTitle>
          <DialogDescription class="text-[13px]">
            {check.error() && !check.loading()
              ? `Could not read what runs there: ${errorMessage(check.error())}`
              : !fresh() || check.loading()
                ? 'Checking what runs there…'
                : landing()
                  ? 'Its lander is landing work right now. Stop it once the landing is done.'
                  : busy()
                    ? `${busy() === 1 ? '1 conversation is' : `${busy()} conversations are`} working there. Stopping ends ${busy() === 1 ? 'it' : 'them'}.`
                    : 'Nothing is working there. It stays stopped after a reboot until you start it.'}
          </DialogDescription>
        </DialogHeader>
        <div class="flex justify-end gap-2">
          <Button onClick={() => setStopping(undefined)} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button
            data-agent-confirm={`Stops the ${props.project.name} server and ends its running agents`}
            disabled={!fresh() || check.loading() || landing()}
            onClick={stop}
            size="sm"
            variant="destructive"
          >
            Stop server
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** @ultimate's context as the user reads it: 950, 18K, 125K, 1.2M. */
function tokens(count: number) {
  if (count < 1000) return String(count)
  if (count < 999_500) return `${Math.round(count / 1000)}K`
  return `${(count / 1_000_000).toFixed(1)}M`
}

/**
 * Tiles in blocks: one per group, in the config's order (local projects outside every group are the last "Other"),
 * then one per machine for remote tiles no group names, each in the order the server listed them.
 */
function blocks(projects: RailProject[]) {
  const map = new Map<string, RailProject[]>()
  for (const project of projects) {
    const key = project.group ? `group:${project.group}` : `machine:${project.machine}`
    map.set(key, [...(map.get(key) ?? []), project])
  }
  return [...map].toSorted(
    ([, a], [, b]) => (a[0].groupIndex ?? Infinity) - (b[0].groupIndex ?? Infinity),
  )
}

const blockName = (projects: RailProject[]) => projects[0].group ?? projects[0].machine

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const isCacheWarm = (project: RailProject, now: number) =>
  project.contextAt !== undefined && project.contextAt + TTL > now

/** "Warm until 14:52" or "Cold since 13:10"; empty while the project's context is unknown. */
function warmLine(project: RailProject, now: number) {
  if (project.contextAt === undefined) return ''
  const until = clock(project.contextAt + TTL)
  return isCacheWarm(project, now) ? `Warm until ${until}` : `Cold since ${until}`
}

/** The flame in a tile's bottom-right corner, while @ultimate's prompt cache is warm; the question badge keeps the top-right one. */
function Flame(props: { project: RailProject; now: number; class?: string }) {
  return (
    <Show when={isCacheWarm(props.project, props.now)}>
      <FlameIcon
        aria-label={warmLine(props.project, props.now)}
        class={cn('size-2.5 text-amber-500', props.class)}
        fill="currentColor"
      />
    </Show>
  )
}

/** A thin arc turning slowly while agents work; reduced motion gets a still dot. Renders nothing when idle. */
function Spinner(props: { busy?: number; paused?: boolean; class?: string }) {
  return (
    <Show
      when={!props.paused}
      fallback={
        <span
          aria-label="paused"
          class={cn('flex size-2.5 items-center justify-center', props.class)}
          data-paused
        >
          <span class="h-2 w-[1.5px] rounded-full bg-muted-foreground/70" />
          <span class="ml-[2px] h-2 w-[1.5px] rounded-full bg-muted-foreground/70" />
        </span>
      }
    >
      <Show when={props.busy}>
        {(busy) => (
          <span
            aria-label={busy() === 1 ? 'working · 1 agent' : `working · ${busy()} agents`}
            class={cn('flex size-2.5 items-center justify-center', props.class)}
            data-working={busy()}
          >
            <svg
              class="size-2.5 animate-spin text-muted-foreground [animation-duration:1.5s] motion-reduce:hidden"
              fill="none"
              viewBox="0 0 10 10"
            >
              <path
                d="M5 1a4 4 0 0 1 4 4"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-width="1.2"
              />
            </svg>
            <span class="hidden size-1 rounded-full bg-muted-foreground motion-reduce:block" />
          </span>
        )}
      </Show>
    </Show>
  )
}

const DAY = 24 * 60 * 60_000

const stale = (project: RailProject, now: number) =>
  project.waitingSince !== undefined && now - project.waitingSince > DAY

/** "3 waiting · newest 2 days ago"; the age follows the rail's clock. */
function waitingHint(project: RailProject, now: number) {
  if (!project.waiting) return undefined
  if (project.waitingSince === undefined) return `${project.waiting} waiting`
  const minutes = Math.max(0, Math.floor((now - project.waitingSince) / 60_000))
  const age =
    minutes < 60
      ? 'just now'
      : minutes < 1440
        ? `${Math.floor(minutes / 60)} h ago`
        : `${Math.floor(minutes / 1440)} ${minutes < 2880 ? 'day' : 'days'} ago`
  return `${project.waiting} waiting · newest ${age}`
}

function Badge(props: { count?: number; class?: string | false; stale?: boolean; hint?: string }) {
  return (
    <Show when={props.count}>
      <span
        aria-label={props.hint}
        class={cn(
          'absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 font-mono text-[9px] leading-none font-semibold',
          props.stale
            ? 'bg-warning/40 text-neutral-900 dark:text-neutral-50'
            : 'bg-warning text-background',
          props.class,
        )}
        title={props.hint}
      >
        {props.count}
      </span>
    </Show>
  )
}

/**
 * A row: the 32px tile with @ultimate's context size under it, which the collapsed rail shows, then the name and cache line the hover reveals.
 */
function Row(props: {
  project: RailProject
  now: number
  leaving: ReturnType<typeof useLeaving>
  rising?: boolean
}) {
  const project = () => props.project
  const viewport = useViewport()
  const compact = () => viewport() !== 'phone'
  return (
    <div
      class={cn(
        'flex w-full shrink-0 items-center gap-1',
        project().parent &&
          'relative pl-0 transition-[padding] duration-150 ease-out before:absolute before:-top-1 before:bottom-0 before:left-0 before:w-px before:bg-border/70 group-hover/rail:pl-2 group-has-[:focus-visible]/rail:pl-2 motion-reduce:transition-none',
      )}
      data-rail-url={project().url}
    >
      <ProjectMenu
        button={
          compact()
            ? 'grid w-0 opacity-0 group-hover/rail:w-8 group-hover/rail:opacity-100 group-has-data-open/rail:w-8 group-has-data-open/rail:opacity-100 group-has-[:focus-visible]/rail:w-8 group-has-[:focus-visible]/rail:opacity-100'
            : undefined
        }
        project={project()}
      >
      <a
        aria-busy={props.leaving.is(project()) ? 'true' : undefined}
        aria-current={project().current ? 'page' : undefined}
        class={cn(
          'flex min-w-0 flex-1 items-start gap-2.5 rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
          project().current
            ? 'bg-accent text-foreground'
            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
        )}
        href={href(project())}
        onClick={props.leaving.open(project())}
        rel={rel(project())}
        target={target(project())}
        title={
          project().remote ? `Opens in a new tab (on ${project().remote})` : undefined
        }
      >
        <span class={cn('flex shrink-0 flex-col items-center', compact() ? 'w-7' : 'w-10')}>
          <span
            class={cn(
              'relative flex shrink-0 items-center justify-center font-mono text-[12px]',
              compact() ? 'size-7' : 'size-10',
            )}
          >
            <Tint
              class={cn(
                'rounded-md',
                props.leaving.is(project()) && 'animate-pulse ring-2 ring-foreground/40',
              )}
              current={project().current}
              project={project()}
            />
            <Face class={cn(!compact() && 'text-[14px]')} project={project()} />
            <Badge
              count={project().waiting}
              hint={waitingHint(project(), props.now)}
              class={props.rising && 'animate-pulse ring-4 ring-warning/50'}
              stale={stale(project(), props.now)}
            />
            <Show when={project().busy || project().paused}>
              <span class="absolute -bottom-0.5 -left-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                <Spinner busy={project().busy} paused={project().paused} />
              </span>
            </Show>
            <Show when={isCacheWarm(project(), props.now)}>
              <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                <Flame now={props.now} project={project()} />
              </span>
            </Show>
          </span>
          <span
            class={cn(
              'font-mono text-[9px] text-muted-foreground tabular-nums',
              compact() ? 'h-2.5 leading-2.5' : 'h-3 leading-3',
            )}
            title={
              project().tokens === undefined
                ? undefined
                : `@ultimate context: ${project().tokens!.toLocaleString()} tokens`
            }
          >
            {project().tokens === undefined ? '' : tokens(project().tokens!)}
          </span>
        </span>
        <span class="min-w-0 flex-1 self-center pr-1 whitespace-nowrap">
          <span class="flex items-center gap-1 text-[12px] text-foreground">
            <span class="truncate">{project().name}</span>
            <Show when={project().remote}>
              <ArrowUpRightIcon class="size-3 shrink-0 text-muted-foreground" />
            </Show>
            <Show when={project().waiting}>
              <span
                class={cn(
                  'ml-auto shrink-0 font-mono text-[10px] text-warning',
                  stale(project(), props.now) && 'opacity-50',
                )}
                title={waitingHint(project(), props.now)}
              >
                {project().waiting} waiting
              </span>
            </Show>
          </span>
          <span
            class="block truncate font-mono text-[10px] text-muted-foreground"
          >
            {[
              project().paused
                ? 'paused'
                : project().busy
                  ? `working · ${project().busy === 1 ? '1 agent' : `${project().busy} agents`}`
                  : '',
              warmLine(project(), props.now),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </a>
      </ProjectMenu>
    </div>
  )
}

/** A block's heading (a group or a machine): a short rule in the collapsed rail, its name once the rail opens. */
function Heading(props: { name: string; first: boolean }) {
  return (
    <div class="relative mt-0.5 flex h-3 w-full shrink-0 items-center">
      <span
        class={cn(
          'mx-auto h-px w-5 bg-border transition-opacity group-hover/rail:opacity-0 group-has-[:focus-visible]/rail:opacity-0',
          props.first && 'invisible',
        )}
      />
      <span class="absolute inset-x-1 truncate font-mono text-[9px] tracking-wider text-muted-foreground/70 uppercase opacity-0 transition-opacity select-none group-hover/rail:opacity-100 group-has-[:focus-visible]/rail:opacity-100">
        {props.name}
      </span>
    </div>
  )
}

const [switcher, setSwitcher] = createSignal(false)

/** "2 questions", "working · 3 agents", then the cache line: the rail's own words for one project. */
function statusLine(project: RailProject, now: number) {
  const changing = project.root ? pending()[project.root] : undefined
  if (changing) return `${changing}…`
  if (project.stopped) return project.hidden ? 'stopped · hidden' : 'stopped'
  const parts = [
    project.hidden ? 'hidden' : '',
    project.waiting ? `${project.waiting} ${project.waiting === 1 ? 'question' : 'questions'}` : '',
    project.paused
      ? 'paused'
      : project.busy
        ? `working · ${project.busy === 1 ? '1 agent' : `${project.busy} agents`}`
        : '',
    warmLine(project, now),
  ]
  return parts.filter(Boolean).join(' · ')
}

function SwitcherRow(props: {
  project: RailProject
  now: number
  leaving: ReturnType<typeof useLeaving>
}) {
  const project = () => props.project
  return (
    <div
      class={cn(
        'flex min-h-14 items-center gap-1 rounded-lg pr-1',
        (project().hidden || project().stopped) && '[&>a]:opacity-55',
        project().parent &&
          'relative ml-2.5 w-[calc(100%-0.625rem)] before:absolute before:-top-1 before:bottom-0 before:-left-px before:w-px before:bg-border/70',
        project().current && 'bg-accent text-foreground',
      )}
    >
      <ProjectMenu button="grid size-11" project={project()}>
      <a
        aria-busy={props.leaving.is(project()) ? 'true' : undefined}
        aria-current={project().current ? 'page' : undefined}
        class="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
        href={project().stopped ? undefined : href(project(), false)}
        onClick={(event) => {
          if (project().stopped) event.preventDefault()
          else if (project().current) {
            event.preventDefault()
            setSwitcher(false)
          } else props.leaving.open(project())(event)
        }}
        rel={rel(project())}
        target={target(project())}
      >
        <span class="relative flex size-10 shrink-0 items-center justify-center font-mono text-[14px]">
          <Tint
            class={cn(
              'rounded-md',
              props.leaving.is(project()) && 'animate-pulse ring-2 ring-foreground/40',
            )}
            current={project().current}
            project={project()}
          />
          <Face project={project()} />
          <Show when={project().busy || project().paused}>
            <span class="absolute -bottom-0.5 -left-0.5 flex size-3.5 items-center justify-center rounded-full bg-background">
              <Spinner busy={project().busy} paused={project().paused} />
            </span>
          </Show>
          <Show when={isCacheWarm(project(), props.now)}>
            <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-background">
              <Flame now={props.now} project={project()} />
            </span>
          </Show>
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1 text-[15px] text-foreground">
            <span class="truncate">{project().name}</span>
            <Show when={project().remote}>
              <ArrowUpRightIcon class="size-3.5 shrink-0 text-muted-foreground" />
            </Show>
          </span>
          <span
            class="block font-mono text-[11px] break-words text-muted-foreground"
          >
            {statusLine(project(), props.now)}
          </span>
        </span>
      </a>
      </ProjectMenu>
      <Show when={project().waiting}>
        <a
          aria-label={waitingHint(project(), props.now)}
          class={cn(
            'flex min-w-11 shrink-0 items-center justify-center self-center rounded-lg px-2 font-mono text-[13px] font-semibold text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60',
            stale(project(), props.now) && 'opacity-50',
          )}
          href={href(project())}
          onClick={props.leaving.open(project())}
          rel={rel(project())}
          style={{ 'min-height': '2.75rem' }}
          target={target(project())}
        >
          {project().waiting}
        </a>
      </Show>
      <Show when={project().hidden && !project().stopped}>
        <Button onClick={() => setHidden(project(), false)} size="sm" variant="ghost">
          Show
        </Button>
      </Show>
      <Show when={project().stopped && !pending()[project().root!]}>
        <Button
          data-agent-confirm={`Starts the ${project().name} server`}
          onClick={() => startServer(project())}
          size="sm"
          variant="outline"
        >
          Start
        </Button>
      </Show>
    </div>
  )
}

/**
 * The phone's project list: every project on a full-screen sheet within the safe areas, a header per group, one row
 * each with its full name and the rail's status words. Esc, the back button and the close button close it.
 */
function Switcher(props: {
  groups: [string, RailProject[]][]
  now: number
  leaving: ReturnType<typeof useLeaving>
}) {
  const close = () => setSwitcher(false)
  const release = holdEscape(close)
  history.pushState({ projectRailSwitcher: true }, '')
  const popped = new AbortController()
  addEventListener('popstate', close, { signal: popped.signal })
  onCleanup(() => {
    setSwitcher(false)
    release()
    popped.abort()
    if (history.state?.projectRailSwitcher) history.back()
  })
  return (
    <div
      aria-label="All projects"
      aria-modal="true"
      class="fixed inset-0 z-[60] flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:inset-y-2 md:right-auto md:left-12 md:w-96 md:rounded-lg md:border md:shadow-xl"
      role="dialog"
    >
      <div class="flex h-14 shrink-0 items-center justify-between border-b border-border/70 pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]">
        <span class="text-[16px] font-semibold">Projects</span>
        <button
          aria-label="Close"
          class="flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={close}
          type="button"
        >
          <XIcon class="size-5" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-[max(0.5rem,env(safe-area-inset-left))] pb-4">
        <For each={props.groups} keyed={(group) => group[0]}>
          {(group) => (
            <section>
              <h2 class="flex items-center gap-2 px-2 pt-4 pb-1 font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
                <span
                  aria-hidden="true"
                  class="size-2 rounded-full bg-[oklch(0.75_0.12_var(--h))]"
                  style={{ '--h': `${group()[1][0].hue ?? 0}` }}
                />
                {blockName(group()[1])}
              </h2>
              <For each={group()[1]} keyed={(project) => project.url}>
                {(project) => (
                  <SwitcherRow leaving={props.leaving} now={props.now} project={project()} />
                )}
              </For>
            </section>
          )}
        </For>
      </div>
      <div class="flex shrink-0 flex-col px-[max(0.5rem,env(safe-area-inset-left))] pb-2">
        <Footer where="phone" />
      </div>
    </div>
  )
}

/**
 * The rail keeps its 44px column in the layout; on hover (or keyboard focus) its panel widens over the app to show
 * names, machines and cache warmth, and narrows again when the pointer leaves.
 */
function Rail() {
  const { projects } = useProjects()
  useMarkSeen()
  const viewport = useViewport()
  const sidebar = useRegionOpen('sidebar')
  const now = useNow(60_000)
  const leaving = useLeaving()
  const home = () => projects().find((project) => project.home)
  const order = useOrder(() =>
    projects().filter((project) => !project.home && !project.hidden && !project.stopped),
  )
  const groups = order.groups
  const everyGroup = createMemo(() =>
    blocks(sortedByPending(projects().filter((project) => !project.home))),
  )
  return (
    <Show when={projects().length >= 2 && (viewport() !== 'phone' || sidebar())}>
      <nav
        aria-label="Projects"
        class={cn('relative shrink-0', viewport() === 'phone' ? 'w-0' : 'w-11')}
      >
        <div
          class={cn(
            'group/rail flex flex-col gap-0.5 overflow-hidden border-r border-border/70 bg-sidebar px-1.5 py-2',
            viewport() === 'phone'
              ? 'fixed inset-y-0 left-[min(85%,26rem)] z-[55] w-14 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-[calc(env(safe-area-inset-bottom)+0.5rem)]'
              : 'absolute inset-y-0 left-0 z-40 w-11 transition-[width,box-shadow] duration-150 ease-out hover:w-64 hover:shadow-xl hover:delay-200 has-[:focus-visible]:w-64 has-[:focus-visible]:shadow-xl has-data-open:w-64 has-data-open:shadow-xl',
          )}
          onPointerDown={order.handlers.onPointerDown}
          onPointerEnter={order.handlers.onPointerEnter}
          onPointerLeave={order.handlers.onPointerLeave}
        >
          <div
            class="-mx-1.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 [scrollbar-width:none]"
            onScroll={order.handlers.onScroll}
          >
            <For each={groups()} keyed={(group) => group[0]}>
              {(group, i) => (
                <div class="contents">
                  <Heading first={i() === 0} name={blockName(group()[1])} />
                  <For each={group()[1]} keyed={(project) => project.url}>
                    {(project) => (
                      <Row
                        leaving={leaving}
                        now={now()}
                        project={project()}
                        rising={order.rising(project())}
                      />
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
          <Show when={viewport() === 'phone'}>
            <button
              aria-label="All projects"
              class="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setSwitcher(true)}
              type="button"
            >
              <LayoutListIcon class="size-4" />
            </button>
            <SortToggle class="grid size-10" />
          </Show>
          <div class="flex w-full shrink-0 items-center gap-1">
            <a
              aria-current={home()?.current ? 'page' : undefined}
              aria-label="Home"
              class={cn(
                'flex min-w-0 flex-1 shrink-0 items-start gap-2.5 rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                home()?.current
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
              href={home() ? href(home()!, false) : '/'}
              onClick={(event) => {
                const project = home()
                if (project) leaving.open(project)(event)
              }}
            >
              <span
                class={cn(
                  'flex shrink-0 flex-col items-center',
                  viewport() === 'phone' ? 'w-10' : 'w-7',
                )}
              >
                <span
                  class={cn(
                    'relative flex shrink-0 items-center justify-center',
                    viewport() === 'phone' ? 'size-10' : 'size-7',
                  )}
                >
                  <HouseIcon class="size-4" />
                  <Show when={home()}>
                    {(project) => (
                      <>
                        <Badge
                          count={project().waiting}
                          hint={waitingHint(project(), now())}
                          stale={stale(project(), now())}
                        />
                        <Show when={isCacheWarm(project(), now())}>
                          <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                            <Flame now={now()} project={project()} />
                          </span>
                        </Show>
                      </>
                    )}
                  </Show>
                </span>
                <span
                  class={cn(
                    'font-mono text-[9px] text-muted-foreground tabular-nums',
                    viewport() === 'phone' ? 'h-3 leading-3' : 'h-2.5 leading-2.5',
                  )}
                  title={
                    home()?.tokens === undefined
                      ? undefined
                      : `@ultimate context: ${home()!.tokens!.toLocaleString()} tokens`
                  }
                >
                  {home()?.tokens === undefined ? '' : tokens(home()!.tokens!)}
                </span>
              </span>
              <span class="min-w-0 flex-1 self-center pr-1 whitespace-nowrap">
                <span class="block text-[12px] text-foreground">Home</span>
                <Show when={home()}>
                  {(project) => (
                    <span
                      class="block truncate font-mono text-[10px] text-muted-foreground"
                    >
                      {warmLine(project(), now())}
                    </span>
                  )}
                </Show>
              </span>
            </a>
            <SortToggle class="hidden group-hover/rail:grid group-has-data-open/rail:grid group-has-[:focus-visible]/rail:grid" />
            <Show when={viewport() !== 'phone'}>
              <button
                aria-label="All projects"
                class="hidden size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none group-hover/rail:grid group-has-data-open/rail:grid group-has-[:focus-visible]/rail:grid hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setSwitcher(true)}
                title="All projects, hidden and stopped too"
                type="button"
              >
                <LayoutListIcon class="size-4" />
              </button>
            </Show>
          </div>
          <Show when={viewport() !== 'phone'}>
            <div class="flex shrink-0 flex-col">
              <Footer where="rail" />
            </div>
          </Show>
        </div>
        <Show when={switcher()}>
          <Switcher groups={everyGroup()} leaving={leaving} now={now()} />
        </Show>
        <Show when={stopping()} keyed>
          {(project) => <StopConfirm project={project} />}
        </Show>
      </nav>
    </Show>
  )
}

export default defineWebExtension({
  slots: { 'shell.rail': [Rail] },
})
