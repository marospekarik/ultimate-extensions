/** @jsxImportSource @solidjs/web */
import {
  ArrowUpRightIcon,
  ArrowDownUpIcon,
  Ellipsis,
  FlameIcon,
  FoldVerticalIcon,
  HouseIcon,
  LayoutListIcon,
  XIcon,
  MoonIcon,
  MoonStarIcon,
} from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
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
  notify,
  ROOT,
  useAction,
  useNow,
  useRegionOpen,
  useSurface,
  useUiState,
  useViewport,
} from '@/sdk/solid'
import { Footer } from './footer.solid.tsx'
import { ManageAction, ProjectsAction, SeenAction } from './refs.ts'
import type { RailOp, RailProject, RailWarm } from './refs.ts'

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

/** Claude's long prompt cache lives an hour from @ultimate's last request (keep-warm's `TTL`). */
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

const isWarm = (project: RailProject) =>
  project.warm !== undefined && heat(project.warm, Date.now()) === 'warm' ? 1 : 0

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
  const [selected] = useUiState<{ key?: string } | null>('ext.inbox.selected', null)
  createEffect(
    () => (surface() === 'inbox' ? /^message:(\d+)$/.exec(selected()?.key ?? '')?.[1] : undefined),
    (id) => {
      if (id) api.action(SeenAction, { message: Number(id) }).catch(() => {})
    },
  )
}

function useProjects() {
  const { data, refetch } = useAction(ProjectsAction, null, {
    conversation: ROOT,
    every: 15_000,
    onError: () => {},
  })
  return { projects: () => data() ?? [], refetch }
}

/** @ultimate's context as the user reads it: 950, 18K, 125K, 1.2M. */
function tokens(count: number) {
  if (count < 1000) return String(count)
  if (count < 999_500) return `${Math.round(count / 1000)}K`
  return `${(count / 1_000_000).toFixed(1)}M`
}

/**
 * The ⋯ menu of a project on this machine: keep-warm on or off, compact then off, Dream, and Dream and fall asleep
 * (or cancel it while armed). An item stays pending
 * until that project answered; the rail then reads again so the flame and size follow.
 */
function ProjectMenu(props: { project: RailProject; refetch: () => unknown; class?: string }) {
  const run = (op: string) =>
    api
      .action(ManageAction, { url: props.project.url, op: op as RailOp })
      .then(() => props.refetch())
      .catch((error: unknown) =>
        notify({
          level: 'error',
          message: `${props.project.name}: ${errorMessage(error)}`,
        }),
      )
  return (
    <DropdownMenu modal={false} onAction={run}>
      <DropdownMenuTrigger
        aria-label={`Actions for ${props.project.name}`}
        class={cn(
          'grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-open:bg-accent data-open:text-foreground',
          props.class,
        )}
      >
        <Ellipsis aria-hidden="true" class="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="min-w-52">
        <Show when={props.project.warm}>
          {(warm) => (
            <DropdownMenuItem class="text-[12.5px]" value={warm().on ? 'warm-off' : 'warm-on'}>
              <FlameIcon aria-hidden="true" />
              {warm().on ? 'Turn warm off' : 'Turn warm on'}
            </DropdownMenuItem>
          )}
        </Show>
        <DropdownMenuItem class="text-[12.5px]" value="compact-off">
          <FoldVerticalIcon aria-hidden="true" />
          Compact and turn warm off
        </DropdownMenuItem>
        <DropdownMenuItem class="text-[12.5px]" value="dream">
          <MoonIcon aria-hidden="true" />
          Dream
        </DropdownMenuItem>
        <Show
          when={props.project.armed}
          fallback={
            <DropdownMenuItem class="text-[12.5px]" value="dream-sleep">
              <MoonStarIcon aria-hidden="true" />
              Dream and fall asleep
            </DropdownMenuItem>
          }
        >
          <DropdownMenuItem class="text-[12.5px]" value="disarm">
            <MoonStarIcon aria-hidden="true" />
            Stay in this chapter
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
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

type Heat = 'warm' | 'cold' | 'off' | 'failed'

/** Keep-warm at a glance, as its own `warm` chip shows it: amber while warm, dimmed while off, red after a failed ping. */
function heat(warm: RailWarm, now: number): Heat {
  if (warm.error !== undefined) return 'failed'
  if (!warm.on) return 'off'
  return warm.lastRequest !== undefined && warm.lastRequest + TTL > now ? 'warm' : 'cold'
}

function warmLine(warm: RailWarm, now: number) {
  const state = heat(warm, now)
  if (state === 'failed') return `Ping failed: ${warm.error}`
  if (state === 'off') return 'Keep warm off'
  if (state === 'warm') return `Warm until ${clock(warm.lastRequest! + TTL)}`
  return warm.lastRequest === undefined
    ? 'On · cold'
    : `On · cold since ${clock(warm.lastRequest + TTL)}`
}

const heatColor: Record<Heat, string> = {
  warm: 'text-amber-500',
  cold: 'text-muted-foreground',
  off: 'text-muted-foreground/30',
  failed: 'text-red-500',
}

/** The flame in a tile's bottom-right corner; the question badge keeps the top-right one. */
function Flame(props: { warm?: RailWarm; now: number; class?: string }) {
  return (
    <Show when={props.warm}>
      {(warm) => {
        const state = () => heat(warm(), props.now)
        return (
          <FlameIcon
            aria-label={warmLine(warm(), props.now)}
            class={cn('size-2.5', heatColor[state()], props.class)}
            data-keep-warm={state()}
            fill={state() === 'warm' || state() === 'failed' ? 'currentColor' : 'none'}
          />
        )
      }}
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

/**
 * The tile's top-left corner: a moon while Dream and fall asleep is armed, a dot once the project fell asleep into a
 * chapter the user has not opened yet.
 */
function Sleep(props: { project: RailProject; class?: string }) {
  return (
    <Show
      when={props.project.armed}
      fallback={
        <Show when={props.project.fresh}>
          {(fresh) => (
            <span
              aria-label={`New chapter ${fresh().number} · ${fresh().chapter}`}
              class={cn(
                'absolute -top-0.5 -left-0.5 size-2 rounded-full bg-brand ring-2 ring-sidebar',
                props.class,
              )}
              data-chapter-fresh={fresh().chapter}
              title={`Fell asleep into chapter ${fresh().number} · ${fresh().chapter}`}
            />
          )}
        </Show>
      }
    >
      <span
        aria-label="Falls asleep after the dream"
        class={cn(
          'absolute -top-1 -left-1 flex size-3.5 items-center justify-center rounded-full bg-sidebar',
          props.class,
        )}
        data-dream-armed
        title="Falls asleep after the dream"
      >
        <MoonIcon class="size-2.5 text-brand" fill="currentColor" />
      </span>
    </Show>
  )
}

/** The hover line's prefix for the same state. */
const sleepLine = (project: RailProject) =>
  project.armed
    ? 'falls asleep after the dream · '
    : project.fresh
      ? `new chapter ${project.fresh.number} · `
      : ''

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
 * A row: the 32px tile with @ultimate's context size under it, which the collapsed rail shows, then the name, keep-warm
 * line and ⋯ menu the hover reveals.
 */
function Row(props: {
  project: RailProject
  now: number
  leaving: ReturnType<typeof useLeaving>
  refetch: () => unknown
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
          project().warm?.error ??
          (project().remote ? `Opens in a new tab (on ${project().remote})` : undefined)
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
            <Sleep project={project()} />
            <Show when={project().busy || project().paused}>
              <span class="absolute -bottom-0.5 -left-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                <Spinner busy={project().busy} paused={project().paused} />
              </span>
            </Show>
            <Show when={project().warm}>
              <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                <Flame now={props.now} warm={project().warm} />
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
            class={cn(
              'block truncate font-mono text-[10px]',
              project().warm && heat(project().warm!, props.now) === 'failed'
                ? 'text-red-500'
                : 'text-muted-foreground',
            )}
          >
            {sleepLine(project())}
            {project().paused
              ? 'paused · '
              : project().busy
                ? `working · ${project().busy === 1 ? '1 agent' : `${project().busy} agents`} · `
                : ''}
            {project().warm ? warmLine(project().warm!, props.now) : 'Keep warm unknown'}
          </span>
        </span>
      </a>
      <Show when={!project().remote}>
        <ProjectMenu
          class="hidden group-hover/rail:grid group-has-data-open/rail:grid group-has-[:focus-visible]/rail:grid"
          project={project()}
          refetch={props.refetch}
        />
      </Show>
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

/** "2 questions", "working · 3 agents", then the keep-warm line: the rail's own words for one project. */
function statusLine(project: RailProject, now: number) {
  const parts = [
    project.waiting ? `${project.waiting} ${project.waiting === 1 ? 'question' : 'questions'}` : '',
    project.paused
      ? 'paused'
      : project.busy
        ? `working · ${project.busy === 1 ? '1 agent' : `${project.busy} agents`}`
        : '',
    sleepLine(project).replace(/ · $/, ''),
    project.warm ? warmLine(project.warm, now) : 'Keep warm unknown',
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
        'flex min-h-14 items-stretch gap-1 rounded-lg',
        project().parent &&
          'relative ml-2.5 w-[calc(100%-0.625rem)] before:absolute before:-top-1 before:bottom-0 before:-left-px before:w-px before:bg-border/70',
        project().current && 'bg-accent text-foreground',
      )}
    >
      <a
        aria-busy={props.leaving.is(project()) ? 'true' : undefined}
        aria-current={project().current ? 'page' : undefined}
        class="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent/60"
        href={href(project(), false)}
        onClick={(event) => {
          if (project().current) {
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
          <Sleep project={project()} />
          <Show when={project().busy || project().paused}>
            <span class="absolute -bottom-0.5 -left-0.5 flex size-3.5 items-center justify-center rounded-full bg-background">
              <Spinner busy={project().busy} paused={project().paused} />
            </span>
          </Show>
          <Show when={project().warm}>
            <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-background">
              <Flame now={props.now} warm={project().warm} />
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
            class={cn(
              'block font-mono text-[11px] break-words',
              project().warm && heat(project().warm!, props.now) === 'failed'
                ? 'text-red-500'
                : 'text-muted-foreground',
            )}
          >
            {statusLine(project(), props.now)}
          </span>
        </span>
      </a>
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
      class="fixed inset-0 z-[60] flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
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
 * names, machines and keep-warm, and narrows again when the pointer leaves.
 */
function Rail() {
  const { projects, refetch } = useProjects()
  useMarkSeen()
  const viewport = useViewport()
  const sidebar = useRegionOpen('sidebar')
  const now = useNow(60_000)
  const leaving = useLeaving()
  const home = () => projects().find((project) => project.home)
  const order = useOrder(() => projects().filter((project) => !project.home))
  const groups = order.groups
  return (
    <Show when={projects().length >= 2 && (viewport() !== 'phone' || sidebar())}>
      <nav
        aria-label="Projects"
        class={cn('relative shrink-0', viewport() === 'phone' ? 'w-0' : 'w-11')}
      >
        <div
          class={cn(
            'group/rail flex flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-r border-border/70 bg-sidebar px-1.5 py-2',
            viewport() === 'phone'
              ? 'fixed inset-y-0 left-[min(85%,26rem)] z-50 w-14 pt-[calc(env(safe-area-inset-top)+0.5rem)]'
              : 'absolute inset-y-0 left-0 z-40 w-11 transition-[width,box-shadow] duration-150 ease-out hover:w-64 hover:shadow-xl hover:delay-200 has-[:focus-visible]:w-64 has-[:focus-visible]:shadow-xl has-data-open:w-64 has-data-open:shadow-xl',
          )}
          {...order.handlers}
        >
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
                        <Show when={project().warm}>
                          <span class="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-sidebar">
                            <Flame now={now()} warm={project().warm} />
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
                      class={cn(
                        'block truncate font-mono text-[10px]',
                        project().warm && heat(project().warm!, now()) === 'failed'
                          ? 'text-red-500'
                          : 'text-muted-foreground',
                      )}
                    >
                      {project().warm ? warmLine(project().warm!, now()) : 'Keep warm unknown'}
                    </span>
                  )}
                </Show>
              </span>
            </a>
            <SortToggle class="hidden group-hover/rail:grid group-has-data-open/rail:grid group-has-[:focus-visible]/rail:grid" />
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
                      refetch={refetch}
                      rising={order.rising(project())}
                    />
                  )}
                </For>
              </div>
            )}
          </For>
          <div class="mt-auto flex shrink-0 flex-col">
            <Show when={viewport() !== 'phone'}>
              <Footer where="rail" />
            </Show>
          </div>
        </div>
        <Show when={viewport() === 'phone' && switcher()}>
          <Switcher groups={groups()} leaving={leaving} now={now()} />
        </Show>
      </nav>
    </Show>
  )
}

export default defineWebExtension({
  slots: { 'shell.rail': [Rail] },
})
