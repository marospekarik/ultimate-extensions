/** @jsxImportSource @solidjs/web */
import { ArrowLeftIcon, ArrowUpIcon, CheckIcon, LoaderCircleIcon, PackageIcon, PinIcon, RefreshCwIcon, ShieldAlertIcon } from '@lucide/solid'
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Switch as Toggle } from '@/components/ui/switch.solid.tsx'
import {
  api,
  cn,
  Conversation,
  definePoint,
  defineWebExtension,
  Dock,
  errorMessage,
  formatAgo,
  Header,
  provide,
  showSurface,
  StatusLine,
  useAction,
  useExtensionUiState,
  useNow,
  useViewport,
} from '@/sdk/solid'
import { permissionText } from './permissions.ts'
import { InstallAction, PinAction, SetCountAction, UninstallAction, UpdateAction, ViewAction } from './refs.ts'
import type { Row, View } from './refs.ts'

const SURFACE = 'marketplace'
type Tab = 'all' | 'installed' | 'updates'

function Tag(props: { children: JSX.Element; tone?: 'warning' | 'success' | 'danger' }) {
  return (
    <span
      class={cn(
        'shrink-0 rounded-sm border px-1 font-mono text-[10.5px] leading-[1.5]',
        props.tone === 'warning' && 'border-warning/40 text-warning',
        props.tone === 'success' && 'border-success/40 text-success',
        props.tone === 'danger' && 'border-destructive/40 text-destructive',
        !props.tone && 'border-border/70 text-muted-foreground',
      )}
    >
      {props.children}
    </span>
  )
}

function Quiet(props: { children: JSX.Element }) {
  return <p class="px-4 py-10 text-center font-mono text-[11.5px] text-muted-foreground/70">{props.children}</p>
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="mt-5">
      <h3 class="mb-2 font-mono text-[10.5px] tracking-wider text-muted-foreground/80 uppercase">{props.title}</h3>
      {props.children}
    </section>
  )
}

/** The fork the offered version (else the entry) was built for. */
const forkOf = (row: Row) => row.offer?.fork ?? row.entry.fork

const label = (id: string) => id.replace(/-/g, ' ')

// ── The list ──

function Card(props: { row: Row; onOpen: () => void; onUpdate: () => void; updating: boolean; running: boolean }) {
  const entry = () => props.row.entry
  return (
    <div class="flex items-start border-b border-border/50 hover:bg-accent/60">
    <Button
      aria-label={`Open ${entry().name}`}
      class="block h-auto min-w-0 flex-1 rounded-none px-4 py-2.5 text-left font-normal whitespace-normal pointer-coarse:py-3.5"
      onClick={props.onOpen}
      size={null}
      variant={null}
    >
      <span class="flex items-center gap-2">
        <span class="min-w-0 truncate text-[13px] font-medium">{entry().name}</span>
        <Show when={props.row.blocked}>
          <Tag tone="danger">Blocked</Tag>
        </Show>
        <Show when={props.row.update && props.row.offer}>
          {(offer) => (
            <Tag tone="warning">
              <ArrowUpIcon class="-mt-px inline size-2.5" /> {offer().version}
            </Tag>
          )}
        </Show>
        <Show when={!props.row.update && props.row.installed}>
          {(own) => <Tag tone="success">{own().pinned ? 'pinned' : 'installed'}</Tag>}
        </Show>
        <Show when={props.row.badge.tone !== 'success'}>
          <Tag tone={props.row.badge.tone}>{props.row.badge.label}</Tag>
        </Show>
        <Show when={forkOf(props.row)}>
          <Tag>fork · not checked</Tag>
        </Show>
        <Show when={!props.row.update}>
          <span class="ml-auto shrink-0 font-mono text-[10.5px] text-muted-foreground">
            {props.row.installed?.version ?? entry().latest}
          </span>
        </Show>
      </span>
      <span class="mt-0.5 line-clamp-2 block text-[12px] leading-snug text-muted-foreground">{entry().description}</span>
      <span class="mt-1 flex gap-2 font-mono text-[10.5px] text-muted-foreground/70">
        <span>{entry().author.login}</span>
        <span>· {label(entry().category)}</span>
        <Show
          fallback={
            <Show when={props.row.downloads > 0}>
              <span>· {props.row.downloads} downloads</span>
            </Show>
          }
          when={props.row.installs !== null}
        >
          <span>· {props.row.installs} installs</span>
        </Show>
      </span>
    </Button>
    <Show when={props.row.update}>
      <Button
        aria-label={`Update ${entry().name}`}
        class="mt-2 mr-3 shrink-0 pointer-coarse:mt-3"
        disabled={props.running}
        onClick={props.onUpdate}
        size="xs"
        variant="outline"
      >
        {props.updating ? 'Updating…' : 'Update'}
      </Button>
    </Show>
    </div>
  )
}

/** What one update run did. `confirm` waits for the user's "Update anyway?" on the detail page. */
type Outcome = { updated: string[]; failed: { id: string; name: string; message: string }[]; confirm: { id: string; name: string }[] }

function UpdateStrip(props: {
  count: number
  run: { done: number; total: number; name: string } | null
  outcome: Outcome | null
  onUpdateAll: () => void
  onOpen: (id: string) => void
  onClose: () => void
}) {
  const summary = (o: Outcome) =>
    [
      o.updated.length && `Updated ${o.updated.length}`,
      o.failed.length && `${o.failed.length} failed`,
      o.confirm.length && `${o.confirm.length} needs your confirm`,
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <div class="space-y-1.5 border-b border-border/50 px-3 py-2">
      <Show when={props.run || props.count > 0}>
        <div class="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/5 py-1 pr-1 pl-2.5 text-[12.5px] text-warning">
          <Show
            fallback={
              <>
                <span>
                  {props.count} {props.count === 1 ? 'update' : 'updates'} available
                </span>
                <Button class="ml-auto" onClick={props.onUpdateAll} size="xs">
                  Update all
                </Button>
              </>
            }
            when={props.run}
          >
            {(run) => (
              <span class="flex min-w-0 items-center gap-2 py-0.5">
                <LoaderCircleIcon class="size-3.5 shrink-0 animate-spin" />
                <span class="truncate">
                  Updating {run().done + 1} of {run().total} · {run().name}
                </span>
              </span>
            )}
          </Show>
        </div>
      </Show>
      <Show when={props.outcome}>
        {(o) => (
          <div class="text-[12px]">
            <p class="flex items-center gap-2">
              <Show when={!o().failed.length && !o().confirm.length}>
                <CheckIcon class="size-3.5 text-success" />
              </Show>
              <span>{summary(o()) || 'Nothing to update.'}</span>
              <Button class="ml-auto text-muted-foreground" onClick={props.onClose} size="xs" variant="ghost">
                Hide
              </Button>
            </p>
            <For each={o().failed}>
              {(f) => (
                <p class="mt-1 text-destructive">
                  <button class="font-medium underline-offset-2 hover:underline" onClick={() => props.onOpen(f.id)} type="button">
                    {f.name}
                  </button>
                  : {f.message}
                </p>
              )}
            </For>
            <For each={o().confirm}>
              {(c) => (
                <p class="mt-1 text-muted-foreground">
                  <button class="font-medium text-foreground underline-offset-2 hover:underline" onClick={() => props.onOpen(c.id)} type="button">
                    {c.name}
                  </button>{' '}
                  is built for a fork. Open it to update it.
                </p>
              )}
            </For>
          </div>
        )}
      </Show>
    </div>
  )
}

// ── The detail ──

const compatText = {
  works: 'The weekly check type-checks it against the latest Ultimate release.',
  'broken-release': 'It does not type-check against the latest Ultimate release. It can fail to load.',
} as const

function CompatNote(props: { row: Row }) {
  return (
    <Show when={props.row.compat}>
      {(compat) => (
        <div
          class={cn(
            'mt-2 rounded-md border px-2.5 py-2 text-[12px]',
            compat().state === 'works' && 'border-success/30',
            compat().state === 'broken-release' && 'border-destructive/40',
          )}
        >
          <p class="flex flex-wrap items-center gap-2">
            <Tag tone={props.row.badge.tone}>{props.row.badge.label}</Tag>
            <Show when={compat().redSince}>
              {(since) => <span class="font-mono text-[10.5px] text-muted-foreground">since {since().slice(0, 10)}</span>}
            </Show>
          </p>
          <p class="mt-1 text-muted-foreground">{compatText[compat().state]}</p>
          <Show when={compat().hidden}>
            <p class="mt-1 text-muted-foreground">Hidden from browse: broken for 30 days. It is removed after 90 days.</p>
          </Show>
          <Show when={compat().state !== 'works'}>
            <p class="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px]">
              <Show when={compat().issue}>
                {(issue) => (
                  <a class="underline-offset-2 hover:underline" href={issue()} rel="noreferrer" target="_blank">
                    Author's issue
                  </a>
                )}
              </Show>
              <a class="underline-offset-2 hover:underline" href={compat().note} rel="noreferrer" target="_blank">
                Migration note
              </a>
            </p>
          </Show>
        </div>
      )}
    </Show>
  )
}

function TrustDialog(props: { author: string | null; busy: boolean; onCancel: () => void; onTrust: () => void }) {
  return (
    <Dialog onOpenChange={(open) => !open && !props.busy && props.onCancel()} open={props.author !== null}>
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="text-[15px]">Trust {props.author}?</DialogTitle>
          <DialogDescription class="text-[13px]">
            This is your first install from this author. Their code runs with your full rights. Listings are not reviewed.
          </DialogDescription>
        </DialogHeader>
        <div class="flex justify-end gap-2">
          <Button disabled={props.busy} onClick={props.onCancel} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button
            data-agent-confirm="Installs third-party code that runs with your full rights."
            disabled={props.busy}
            onClick={props.onTrust}
            size="sm"
          >
            {props.busy ? 'Installing…' : `Trust ${props.author} and install`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ForkDialog(props: {
  fork: { fork: string; kind: 'install' | 'update' } | null
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const verb = () => (props.fork?.kind === 'update' ? 'Update' : 'Install')
  return (
    <Dialog onOpenChange={(open) => !open && !props.busy && props.onCancel()} open={props.fork !== null}>
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="text-[15px]">Built for {props.fork?.fork}</DialogTitle>
          <DialogDescription class="text-[13px]">
            This extension is built for {props.fork?.fork}. Your Ultimate does not track that fork, so it may not load.{' '}
            {verb()} anyway?
          </DialogDescription>
        </DialogHeader>
        <div class="flex justify-end gap-2">
          <Button disabled={props.busy} onClick={props.onCancel} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button
            data-agent-confirm="Installs code that was not checked against this Ultimate. It runs with your full rights."
            disabled={props.busy}
            onClick={props.onConfirm}
            size="sm"
          >
            {props.busy ? 'Working…' : `${verb()} anyway`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function BlockNote(props: { row: Row }) {
  return (
    <Show when={props.row.blocked}>
      {(block) => (
        <div class="mt-4 rounded-md border border-destructive/40 px-3 py-2 text-[12.5px]" role="alert">
          <p class="flex items-center gap-2">
            <Tag tone="danger">Blocked</Tag>
            <span class="font-medium text-destructive">{block().reason}</span>
            <span class="font-mono text-[10.5px] text-muted-foreground">{block().blockedAt}</span>
          </p>
          <p class="mt-1">{block().note}</p>
          <Show when={block().issue}>
            {(issue) => (
              <p class="mt-1 font-mono text-[11px]">
                <a class="underline-offset-2 hover:underline" href={issue()} rel="noreferrer" target="_blank">
                  Report
                </a>
              </p>
            )}
          </Show>
          <Show when={props.row.installed}>
            <p class="mt-1 text-muted-foreground">The Market does not remove it. Uninstall it if you do not trust it.</p>
          </Show>
        </div>
      )}
    </Show>
  )
}

function ConsentDialog(props: { open: boolean; busy: boolean; onAnswer: (count: boolean) => void }) {
  return (
    <Dialog onOpenChange={() => {}} open={props.open}>
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="text-[15px]">Count this install?</DialogTitle>
          <DialogDescription class="text-[13px]">
            Help authors see how many people use their extension. The Market then sends one ping when you install or update:
            the extension id, its version and a random install id. It sends no project or user data. You can turn this off at
            any time.
          </DialogDescription>
        </DialogHeader>
        <div class="flex justify-end gap-2">
          <Button disabled={props.busy} onClick={() => props.onAnswer(false)} size="sm" variant="ghost">
            Don't send
          </Button>
          <Button disabled={props.busy} onClick={() => props.onAnswer(true)} size="sm" variant="outline">
            Send
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Detail(props: {
  row: Row
  level: number
  ultimate: string
  onChanged: (message: string) => void
  onSettled: () => void
}) {
  const entry = () => props.row.entry
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [trust, setTrust] = createSignal<string | null>(null)
  // The consent dialog asks once; `trusted` carries the trust answer across it.
  // `forkOk` carries the fork answer the same way.
  const [consent, setConsent] = createSignal<{ kind: 'install' | 'update'; trusted: boolean; forkOk: boolean } | null>(null)
  // The fork answer a later trust step reuses.
  const [trustForkOk, setTrustForkOk] = createSignal(false)
  const [fork, setFork] = createSignal<{ fork: string; kind: 'install' | 'update' } | null>(null)
  const act = async (what: string, call: () => Promise<string | null>) => {
    setBusy(what)
    setError(null)
    try {
      const message = await call()
      if (message) props.onChanged(message)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(null)
    }
  }
  const install = (trusted: boolean, count?: boolean, forkOk = false) =>
    act('install', async () => {
      const result = await api.action(InstallAction, { id: entry().id, trust: trusted, count, forkOk })
      if (result.status === 'fork') {
        setFork({ fork: result.fork, kind: 'install' })
        return null
      }
      if (result.status === 'trust') {
        setTrustForkOk(forkOk)
        setTrust(result.author)
        return null
      }
      if (result.status === 'consent') {
        setTrust(null)
        setConsent({ kind: 'install', trusted, forkOk })
        return null
      }
      setTrust(null)
      return `Installed ${entry().name} ${result.version}. It is on now.`
    })
  const update = (to: string, count?: boolean, forkOk = false) =>
    act('update', async () => {
      const result = await api.action(UpdateAction, { id: entry().id, count, forkOk })
      if (result.status === 'fork') {
        setFork({ fork: result.fork, kind: 'update' })
        return null
      }
      if (result.status === 'consent') {
        setConsent({ kind: 'update', trusted: false, forkOk })
        return null
      }
      return `Updated ${entry().name} to ${to}.`
    })
  // The answer is saved before the install runs, so the switch follows it even when the install fails.
  const answer = async (count: boolean) => {
    const asked = consent()
    setConsent(null)
    if (!asked) return
    if (asked.kind === 'update') await update(props.row.offer?.version ?? '', count, asked.forkOk)
    else await install(asked.trusted, count, asked.forkOk)
    props.onSettled()
  }
  const confirmFork = async () => {
    const asked = fork()
    setFork(null)
    if (!asked) return
    if (asked.kind === 'update') await update(props.row.offer?.version ?? '', undefined, true)
    else await install(false, undefined, true)
    props.onSettled()
  }
  return (
    <>
      <Show when={entry().screenshots?.length}>
        <div class="mb-4 flex gap-2 overflow-x-auto">
          <For each={entry().screenshots}>
            {(url) => (
              <img
                alt={`${entry().name} screenshot`}
                class="max-h-60 max-w-full rounded-md border border-border/70 object-contain"
                loading="lazy"
                referrerpolicy="no-referrer"
                src={url}
              />
            )}
          </For>
        </div>
      </Show>

      <div class="flex items-start gap-3">
        <div class="min-w-0 flex-1">
          <h2 class="text-[16px] leading-tight font-semibold">{entry().name}</h2>
          <p class="mt-1 text-[13px] text-muted-foreground">{entry().description}</p>
          <p class="mt-1.5 flex flex-wrap gap-x-2 font-mono text-[11px] text-muted-foreground">
            <a class="hover:underline" href={entry().author.url} rel="noreferrer" target="_blank">
              {entry().author.login}
            </a>
            <span>· v{props.row.installed?.version ?? props.row.offer?.version ?? entry().latest}</span>
            <Show when={props.row.installs !== null}>
              <span>· {props.row.installs} installs</span>
            </Show>
            <Show when={props.row.installs30d !== null}>
              <span>· {props.row.installs30d} in 30 days</span>
            </Show>
            <span>· {props.row.downloads} downloads</span>
            <Show when={entry().license}>
              <span>· {entry().license}</span>
            </Show>
          </p>
          <Show when={entry().requires?.length}>
            <p class="mt-1 font-mono text-[11px] text-muted-foreground">requires {entry().requires?.join(', ')}</p>
          </Show>
          <p
            class={cn(
              'mt-1 font-mono text-[11px]',
              !props.row.offer
                ? 'text-warning'
                : forkOf(props.row) || (props.row.compat && props.row.compat.state !== 'works')
                  ? 'text-muted-foreground'
                  : 'text-success',
            )}
          >
            {props.row.offer && forkOf(props.row)
              ? `API level fits your Ultimate ${props.ultimate} (API level ${props.level})`
              : props.row.offer
              ? `works with your Ultimate ${props.ultimate} (API level ${props.level})`
              : `not compatible with your Ultimate ${props.ultimate} (API level ${props.level})`}
          </p>
          <Show when={forkOf(props.row)}>
            {(fork) => (
              <>
                <p class="mt-1.5">
                  <Tag>Built for {fork()} · not checked</Tag>
                </p>
                <p class="mt-1 text-[12px] text-muted-foreground">
                  Not checked: the registry checked the archive, the license and the block list. It did not type-check the code
                  against any Ultimate.
                </p>
              </>
            )}
          </Show>
          <CompatNote row={props.row} />
        </div>
      </div>
      <BlockNote row={props.row} />

      <div class="mt-4 flex flex-wrap items-center gap-2">
        <Show
          fallback={
            <Show
              fallback={
                <Show when={!props.row.blocked}>
                  <p class="text-[12.5px] text-warning">Not compatible with your Ultimate.</p>
                </Show>
              }
              when={!props.row.blocked && props.row.offer}
            >
              {(offer) => (
                <Button
                  disabled={busy() !== null}
                  onClick={() => install(false)}
                  size="sm"
                >
                  {busy() === 'install' ? 'Installing…' : `Install ${offer().version}`}
                </Button>
              )}
            </Show>
          }
          when={props.row.installed}
        >
          {(own) => (
            <>
              <Show when={!props.row.blocked && props.row.update && props.row.offer}>
                {(offer) => (
                  <Button disabled={busy() !== null} onClick={() => update(offer().version)} size="sm">
                    {busy() === 'update' ? 'Updating…' : `Update to ${offer().version}`}
                  </Button>
                )}
              </Show>
              <Button
                aria-label={`${own().pinned ? 'Unpin' : 'Pin'} ${entry().name}`}
                disabled={busy() !== null}
                onClick={() =>
                  act('pin', async () => {
                    await api.action(PinAction, { id: entry().id, pinned: !own().pinned })
                    return own().pinned ? `Unpinned ${entry().name}.` : `Pinned ${entry().name} at ${own().version}.`
                  })
                }
                size="sm"
                variant="outline"
              >
                <PinIcon class="size-3.5" />
                {own().pinned ? 'Unpin' : 'Pin'}
              </Button>
              <Button
                aria-label={`Uninstall ${entry().name}`}
                data-agent-confirm="Deletes the extension's folder from ~/.ultimate/extensions."
                disabled={busy() !== null}
                onClick={() =>
                  act('uninstall', async () => {
                    await api.action(UninstallAction, { id: entry().id })
                    return `Uninstalled ${entry().name}.`
                  })
                }
                size="sm"
                variant="outline"
              >
                {busy() === 'uninstall' ? 'Removing…' : 'Uninstall'}
              </Button>
              <span class="font-mono text-[11px] text-muted-foreground">installed {own().version}</span>
            </>
          )}
        </Show>
      </div>
      <Show when={error()}>
        <p class="mt-2 text-[12.5px] text-error">{error()}</p>
      </Show>

      <p class="mt-4 flex items-start gap-2 rounded-md border border-warning/40 px-3 py-2 text-[12.5px] text-warning">
        <ShieldAlertIcon class="mt-0.5 size-3.5 shrink-0" />
        Listings are not reviewed. Extensions run with your full rights.
      </p>

      <Section title="Permissions">
        <Show
          fallback={<p class="font-mono text-[11.5px] text-muted-foreground/70">{entry().inferred ? 'None detected.' : 'None declared.'}</p>}
          when={entry().permissions?.length}
        >
          <ul class="space-y-1 text-[12.5px]">
            <For each={entry().permissions}>
              {(permission) => (
                <li class="flex gap-2">
                  <span class="w-28 shrink-0 font-mono text-[11px] text-muted-foreground">{permission}</span>
                  {permissionText(permission)}
                </li>
              )}
            </For>
          </ul>
          <p class="mt-1 text-[11.5px] text-muted-foreground/70">
            {entry().inferred
              ? 'Detected from the code. The author declared none, and a scan can miss some. Ultimate does not enforce them.'
              : 'Declared by the author. Ultimate does not enforce them.'}
          </p>
        </Show>
      </Section>

      <Section title="Source">
        <p class="font-mono text-[12px]">
          <a class="hover:underline" href={`https://github.com/${entry().repo}`} rel="noreferrer" target="_blank">
            {entry().repo}
          </a>
          <Show when={props.row.offer}>
            {(offer) => <span class="text-muted-foreground"> · {offer().tag} · sha256 {offer().sha256.slice(0, 12)}…</span>}
          </Show>
        </p>
        <Show when={entry().folder}>
          <p class="mt-1 text-[11.5px] text-muted-foreground/70">
            Another repo listed "{entry().folder}" first. Both install into ~/.ultimate/extensions/{entry().folder}/, so only one can be installed.
          </p>
        </Show>
      </Section>
      <ConsentDialog busy={busy() !== null} onAnswer={answer} open={consent() !== null} />
      <ForkDialog busy={busy() !== null} fork={fork()} onCancel={() => setFork(null)} onConfirm={() => void confirmFork()} />
      <TrustDialog
        author={trust()}
        busy={busy() === 'install'}
        onCancel={() => setTrust(null)}
        onTrust={() => void install(true, undefined, trustForkOk())}
      />
    </>
  )
}

// ── The surface ──

function Marketplace() {
  const list = useAction(ViewAction, null, { every: 5 * 60_000, focus: true })
  const [tab, setTab] = useExtensionUiState<Tab>('tab', 'all')
  const [selected, setSelected] = useExtensionUiState<string | null>('selected', null)
  const [query, setQuery] = createSignal('')
  const [category, setCategory] = createSignal('')
  const [done, setDone] = createSignal<string | null>(null)
  const [refreshing, setRefreshing] = createSignal(false)
  const [run, setRun] = createSignal<{ done: number; total: number; id: string; name: string } | null>(null)
  const [outcome, setOutcome] = createSignal<Outcome | null>(null)
  // The ids an update run waits to start until the install count question has its answer.
  const [askCount, setAskCount] = createSignal<string[] | null>(null)
  const viewport = useViewport()
  const phone = () => viewport() === 'phone'
  const now = useNow(60_000)
  const ok = (): View | undefined => {
    const data = list.data()
    return data?.status === 'ok' ? data : undefined
  }
  const setup = () => {
    const data = list.data()
    return data?.status === 'setup' ? data : undefined
  }
  const rows = () => ok()?.rows ?? []
  const updates = () => rows().filter((row) => row.update).length
  const categories = createMemo(() => [...new Set(rows().map((row) => row.entry.category))].sort())
  const shown = createMemo(() => {
    const text = query().trim().toLowerCase()
    return rows().filter(
      (row) =>
        (tab() === 'all' || (tab() === 'installed' ? row.installed : row.update)) &&
        (!row.compat?.hidden || row.installed) &&
        (!row.blocked || row.installed) &&
        (!category() || row.entry.category === category()) &&
        (!text || `${row.entry.name} ${row.entry.id} ${row.entry.description} ${row.entry.author.login}`.toLowerCase().includes(text)),
    )
  })
  const current = createMemo(() => rows().find((row) => row.entry.id === selected()) ?? null)
  const refresh = async () => {
    setRefreshing(true)
    try {
      await api.action(ViewAction, { refresh: true })
      await list.refetch()
    } finally {
      setRefreshing(false)
    }
  }
  const setCount = async (count: boolean) => {
    await api.action(SetCountAction, { count })
    await list.refetch()
  }
  // One update after another: the server runs one change at a time anyway. A failure or a fork confirm does not stop the rest.
  const runUpdates = async (ids: string[]) => {
    if (run()) return
    if (ok()?.countInstalls === null) return setAskCount(ids)
    const result: Outcome = { updated: [], failed: [], confirm: [] }
    setOutcome(null)
    for (const [index, id] of ids.entries()) {
      const name = rows().find((row) => row.entry.id === id)?.entry.name ?? id
      setRun({ done: index, total: ids.length, id, name })
      try {
        const answer = await api.action(UpdateAction, { id })
        if (answer.status === 'done') result.updated.push(name)
        else if (answer.status === 'fork') result.confirm.push({ id, name })
        else result.failed.push({ id, name, message: 'The install count question has no answer.' })
      } catch (caught) {
        result.failed.push({ id, name, message: errorMessage(caught) })
      }
      void list.refetch()
    }
    setRun(null)
    setOutcome(result)
    await list.refetch()
  }
  const answerCount = async (count: boolean) => {
    const ids = askCount()
    setAskCount(null)
    await setCount(count)
    if (ids) await runUpdates(ids)
  }
  const updateAll = () => void runUpdates(rows().filter((row) => row.update).map((row) => row.entry.id))
  const open = (id: string | null) => {
    setDone(null)
    setSelected(id)
  }
  return (
    <>
      <Header>
        <Show when={phone() && current()}>
          <Button aria-label="All extensions" class="size-7 shrink-0 pointer-coarse:size-9" onClick={() => open(null)} size="icon" variant="ghost">
            <ArrowLeftIcon class="size-4" />
          </Button>
        </Show>
        <span class="flex min-w-0 items-center gap-2 text-[13px] font-medium">
          <PackageIcon class="size-4 shrink-0 text-muted-foreground" />
          <span class="max-md:hidden">Market</span>
          <Show when={ok()}>
            {(data) => (
              <span class="truncate font-mono text-[11.5px] font-normal text-muted-foreground">
                {data().rows.length} extensions · fetched {formatAgo(Date.parse(data().fetchedAt), now())}
              </span>
            )}
          </Show>
        </span>
        <Button
          aria-label="Refresh the catalogue"
          class="ml-auto pointer-coarse:size-11"
          disabled={refreshing()}
          onClick={() => void refresh()}
          size="icon-xs"
          variant="ghost"
        >
          <RefreshCwIcon class={cn((refreshing() || list.loading()) && 'animate-spin')} />
        </Button>
      </Header>
      <div class="flex min-h-0 flex-1">
        <Switch>
          <Match when={setup()}>{(data) => <Quiet>{data().reason}</Quiet>}</Match>
          <Match when={list.error() && !list.data()}>
            <Quiet>{list.error()?.message}</Quiet>
          </Match>
          <Match when={!list.data()}>
            <Quiet>loading…</Quiet>
          </Match>
          <Match when={ok()}>
            {(data) => (
              <>
                <Show when={!phone() || !current()}>
                  <nav class={cn('flex min-h-0 flex-col bg-sidebar', phone() ? 'flex-1' : 'w-96 shrink-0 border-r border-border/70')}>
                    <div class="space-y-2 border-b border-border/50 px-3 py-2">
                      <Input aria-label="Search extensions" onValueChange={setQuery} placeholder="Search" value={query()} />
                      <div class="flex items-center gap-2">
                        <SegmentedControl aria-label="Show" bind={[tab, setTab]}>
                          <SegmentedControlItem value="all">All</SegmentedControlItem>
                          <SegmentedControlItem value="installed">Installed</SegmentedControlItem>
                          <SegmentedControlItem value="updates">Updates{updates() ? ` ${updates()}` : ''}</SegmentedControlItem>
                        </SegmentedControl>
                        <select
                          aria-label="Category"
                          class="ml-auto h-7 min-w-0 rounded-md border border-input bg-background px-1.5 font-mono text-[11px]"
                          onChange={(event) => setCategory(event.currentTarget.value)}
                          value={category()}
                        >
                          <option value="">all categories</option>
                          <For each={categories()}>{(name) => <option value={name}>{label(name)}</option>}</For>
                        </select>
                      </div>
                      <div class="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                        <Toggle
                          aria-label="Count my installs"
                          bind={[() => data().countInstalls === true, (on: boolean) => void setCount(on)]}
                        />
                        <span>Count my installs</span>
                        <a
                          class="ml-auto underline-offset-2 hover:underline"
                          href="https://ultimate-extensions.pages.dev/policy/#privacy"
                          rel="noreferrer"
                          target="_blank"
                        >
                          What is sent
                        </a>
                      </div>
                      <Show when={data().stale}>
                        <p class="text-[11.5px] text-warning">Showing the last good copy. {data().stale}</p>
                      </Show>
                    </div>
                    <Show when={tab() !== 'installed' && (updates() > 0 || run() || outcome())}>
                      <UpdateStrip
                        count={updates()}
                        onClose={() => setOutcome(null)}
                        onOpen={(id) => open(id)}
                        onUpdateAll={updateAll}
                        outcome={outcome()}
                        run={run()}
                      />
                    </Show>
                    <div class="min-h-0 flex-1 overflow-y-auto">
                      <Show fallback={<Quiet>Nothing matches.</Quiet>} when={shown().length}>
                        <For each={shown()} keyed={(row) => row.entry.id}>
                          {(row) => (
                            <Card
                              onOpen={() => open(row().entry.id)}
                              onUpdate={() => void runUpdates([row().entry.id])}
                              row={row()}
                              running={run() !== null}
                              updating={run()?.id === row().entry.id}
                            />
                          )}
                        </For>
                      </Show>
                    </div>
                  </nav>
                </Show>
                <Show when={!phone() || current()}>
                  <main class="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5 max-md:px-4 max-md:py-4">
                    <div class="mx-auto max-w-3xl">
                      <Show fallback={<Quiet>Pick an extension.</Quiet>} when={current()}>
                        {(row) => (
                          <>
                            <Show when={done()}>
                              {(message) => (
                                <p class="mb-3 flex items-center gap-2 text-[13px]">
                                  <CheckIcon class="size-4 text-success" />
                                  {message()}
                                </p>
                              )}
                            </Show>
                            <Show when={phone()}>
                              <Button class="-ml-2 mb-2 gap-1 text-muted-foreground" onClick={() => open(null)} size="sm" variant="ghost">
                                <ArrowLeftIcon class="size-3.5" />
                                All extensions
                              </Button>
                            </Show>
                            <Detail
                              level={data().level}
                              ultimate={data().ultimate}
                              onChanged={(message) => {
                                setDone(message)
                                void list.refetch()
                              }}
                              onSettled={() => void list.refetch()}
                              row={row()}
                            />
                          </>
                        )}
                      </Show>
                    </div>
                  </main>
                </Show>
              </>
            )}
          </Match>
        </Switch>
        <Show when={viewport() === 'desktop'}>
          <Dock>
            <Conversation variant="dock" />
          </Dock>
        </Show>
      </div>
      <StatusLine />
      <ConsentDialog busy={false} onAnswer={(count) => void answerCount(count)} open={askCount() !== null} />
    </>
  )
}

/** The manager's `RequirementActions` point (`extensions/manager/points.web.ts`), declared by its id. */
type Requirement = { name: string; minimum: string; version?: string }
const RequirementActions = definePoint<Requirement, JSX.Element>('manager.requirement-actions')

/** Install or Update on the Inbox item of a project requirement: it opens the extension's Market page. */
function RequirementButton(props: Requirement) {
  const list = useAction(ViewAction, null)
  const [, setSelected] = useExtensionUiState<string | null>('selected', null)
  const row = () => {
    const data = list.data()
    return data?.status === 'ok' ? data.rows.find((each) => each.entry.id === props.name) : undefined
  }
  const atLeast = (version: string) => {
    const [have, want] = [version, props.minimum].map((text) => text.split('.').map(Number))
    const step = have!.findIndex((part, index) => part !== want![index])
    return step === -1 || have![step]! > want![step]!
  }
  const fits = () => {
    const offer = row()?.offer
    return offer && atLeast(offer.version) ? offer : undefined
  }
  const open = () => {
    setSelected(props.name)
    showSurface(SURFACE)
  }
  return (
    <Switch>
      <Match when={list.loading() && !list.data()}>
        <Quiet>Checking the Market…</Quiet>
      </Match>
      <Match when={fits()}>
        {(offer) => (
          <Button class="h-7 px-2.5 text-[12px]" onClick={open} size="sm">
            {props.version ? 'Update' : 'Install'} {props.name} {offer().version}
          </Button>
        )}
      </Match>
      <Match when={row()}>
        <p class="text-[12px] text-muted-foreground">
          The Market has no {props.name} {props.minimum} or newer that fits this Ultimate
          {row()!.offer ? `; its newest is ${row()!.offer!.version}` : ''}.
        </p>
      </Match>
      <Match when={list.data()}>
        <p class="text-[12px] text-muted-foreground">The Market doesn't list {props.name}.</p>
      </Match>
    </Switch>
  )
}

function UpdateCount() {
  const list = useAction(ViewAction, null, { every: 10 * 60_000 })
  const count = () => {
    const data = list.data()
    return data?.status === 'ok' ? data.rows.filter((row) => row.update).length : 0
  }
  return (
    <Show when={count() > 0}>
      <span class="font-mono text-[10.5px] text-warning">{count()}</span>
    </Show>
  )
}

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Market',
      icon: PackageIcon,
      description: 'Browse and install community extensions',
      order: 60,
      component: Marketplace,
      badge: UpdateCount,
    },
  ],
  provides: [provide(RequirementActions, RequirementButton)],
  commands: [{ id: 'marketplace.open', title: 'Open the extension marketplace', run: (context) => context.showSurface(SURFACE) }],
})
