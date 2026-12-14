import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { Item, Outcome } from './refs.ts'

const exec = promisify(execFile)
const HOUR = 3600

/** Runs a program with fixed arguments; tests replace it. */
export type Run = (file: string, args: string[]) => Promise<string>
export const run: Run = async (file, args) => (await exec(file, args, { timeout: 60_000 })).stdout

type Proc = { pid: number; ppid: number; age: number; kb: number; args: string }
export type Candidate = Item & { stop: [string, string[]] }

const CONTAINERS: Record<string, string> = {
  'lora-pilot': 'LoRA Pilot / ComfyUI container',
  'bot-reddit': 'Paused social bot container',
  'x-demo': 'Paused social bot container',
  'cua-runsc-helper': 'Computer-use sandbox helper',
  'honcho-dashboard': 'Honcho web dashboard (API keeps running)',
  memos: 'Memos notes app',
}
const SERVICES = [
  'lora-pilot-studio-mockup',
  'lp-studio-mockup-8793',
  'researcher-browser',
  'shared-browser',
  'hermes-dashboard',
  'wn-agent-hermes-coder',
  'gbrain-http',
  'qmd-daemon',
  'livesync-cli',
  'ordillect-map',
  'forma-preview-proxy',
  'forma-preview-tunnel',
]
/** Never offered and never stopped, whatever the page sends. */
const NEVER = [/^svc:ultimate$/, /^svc:ultimate@.*-Projects-hub$/, /honcho-(api|database|deriver|redis)|ntfy|protonmail|radicale/]

export const never = (id: string) => NEVER.some((pattern) => pattern.test(id))

export function toMb(usage: string): number {
  const match = /^([\d.]+)\s*(B|KiB|MiB|GiB|TiB|kB|MB|GB)$/.exec(usage.trim())
  if (!match) return 0
  const unit = { B: 1 / 1048576, KiB: 1 / 1024, kB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024, TiB: 1048576 }[match[2]!]!
  return Math.round(Number(match[1]) * unit)
}

export async function availableMb(): Promise<number> {
  const text = await readFile('/proc/meminfo', 'utf8')
  return Math.round(Number(/MemAvailable:\s+(\d+) kB/.exec(text)![1]) / 1024)
}

async function processes(go: Run): Promise<Proc[]> {
  const out = await go('ps', ['-eo', 'pid=,ppid=,etimes=,rss=,args='])
  return out.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    return m ? [{ pid: +m[1]!, ppid: +m[2]!, age: +m[3]!, kb: +m[4]!, args: m[5]! }] : []
  })
}

async function carriesRunGroup(pid: number): Promise<boolean> {
  try {
    return (await readFile(`/proc/${pid}/environ`, 'utf8')).includes('ULTIMATE_RUN_GROUP=')
  } catch {
    return false
  }
}

const projectOf = (unit: string) => unit.replace(/^ultimate@home-kiddo-(Projects-)?/, '').replace(/\.service$/, '').replaceAll('\\x2d', '-')

export async function candidates(go: Run = run, ownUnit = ''): Promise<Candidate[]> {
  const found: Candidate[] = []
  const procs = await processes(go)

  for (const line of (await go('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.MemUsage}}'])).split('\n')) {
    const [name, usage] = line.split('\t')
    if (name && usage && CONTAINERS[name])
      found.push({ id: `docker:${name}`, label: CONTAINERS[name]!, mb: toMb(usage.split('/')[0]!), restart: `docker start ${name}`, stop: ['docker', ['stop', name]] })
  }

  const units = (await go('systemctl', ['--user', 'list-units', 'ultimate@*', '--no-legend', '--plain']))
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0]!)
    .filter((name) => name.startsWith('ultimate@') && name.endsWith('.service'))
  for (const unit of [...SERVICES.map((name) => `${name}.service`), ...units]) {
    if (unit === ownUnit) continue
    if ((await go('systemctl', ['--user', 'is-active', unit]).catch(() => '')).trim() !== 'active') continue
    const memory = Number((await go('systemctl', ['--user', 'show', unit, '-p', 'MemoryCurrent', '--value'])).trim())
    const name = unit.replace(/\.service$/, '')
    const project = unit.startsWith('ultimate@') ? projectOf(unit) : undefined
    const landing = project && procs.some((p) => p.args.includes('/lander/') && p.args.includes(`/projects/${project}-`))
    found.push({
      id: `svc:${name}`,
      label: project ? `Ultimate project: ${project}` : name,
      mb: Number.isFinite(memory) ? Math.round(memory / 1048576) : 0,
      restart: `systemctl --user start '${unit}'`,
      ...(landing ? { warning: 'Its lander is running now' } : {}),
      stop: ['systemctl', ['--user', 'stop', unit]],
    })
  }

  const bb = procs.filter((p) => p.args.includes('bb-app/server/dist/index.js'))
  if (bb.length)
    found.push({ id: 'bb', label: 'BB app (server + host daemon)', mb: Math.round(bb[0]!.kb / 1024), restart: 'bb-app start', stop: ['sh', ['-c', "pkill -f 'node_modules/bb-app/'; pkill -f 'bin/bb-app start'; true"]] })

  for (const p of procs) {
    const hermes = /hermes\/tools\/python.*-I -c/.test(p.args) && p.age > 6 * HOUR
    const chrome = /ms-playwright\/chromium.*--headless/.test(p.args) && p.age > 2 * HOUR && !procs.find((q) => q.pid === p.ppid)?.args.includes('chrome')
    if (!hermes && !chrome) continue
    if (p.args.includes('/lander/') || (await carriesRunGroup(p.pid))) continue
    found.push({
      id: `${hermes ? 'hermes' : 'chrome'}:${p.pid}`,
      label: `${hermes ? 'Hermes tool run' : 'Old headless Chromium'}, ${Math.floor(p.age / HOUR)} h old (pid ${p.pid})`,
      mb: Math.round(p.kb / 1024),
      restart: hermes ? 'starts again when Hermes needs it' : 'starts again when a tool needs it',
      stop: ['kill', [String(p.pid)]],
    })
  }
  return found.filter((item) => !never(item.id)).sort((a, b) => b.mb - a.mb)
}

/** Stops only ids on a freshly built list; anything else is refused. */
export async function stop(ids: string[], go: Run = run, ownUnit = '', settle = 2000): Promise<Outcome> {
  const before = await availableMb()
  const list = await candidates(go, ownUnit)
  const results: Outcome['results'] = []
  for (const id of ids) {
    const item = never(id) ? undefined : list.find((each) => each.id === id)
    if (!item) {
      results.push({ id, ok: false, error: 'not on the list of things safe to stop' })
      continue
    }
    try {
      await go(...item.stop)
      results.push({ id, ok: true })
    } catch (error) {
      results.push({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  if (settle) await new Promise((resolve) => setTimeout(resolve, settle))
  return { before, after: await availableMb(), results }
}
