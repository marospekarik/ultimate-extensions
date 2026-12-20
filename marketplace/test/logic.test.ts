import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  badgeOf,
  remotesName,
  readCompat,
  blockOf,
  blockedSource,
  readCountSetting,
  writeCountSetting,
  compatSource,
  archiveFolder,
  checkArchiveEntries,
  checkManifest,
  checkSha,
  checkTarget,
  lockFolder,
  chooseVersion,
  levelOf,
  lockText,
  readLock,
  satisfies,
  selectUpdates,
  sha256Of,
  statsSource,
} from '../logic.ts'
import type { BlockEntry, Catalogue, CatalogueEntry, Lock } from '../logic.ts'

const compat = { levels: [{ level: 1, from: 'v2026.12.0' }, { level: 2, from: 'v2027.1.0' }], pinned: 'v2026.12.1' }
const version = (v: string, sdk: string) => ({ version: v, tag: `x/v${v}`, sdk, url: 'https://example.com/x.tgz', sha256: 'a'.repeat(64) })
const entry = (id: string, versions: ReturnType<typeof version>[]): CatalogueEntry => ({
  id, name: id, description: 'd', category: 'workflow', author: { login: 'a' }, repo: 'a/b', latest: versions[0]!.version, versions,
})
const own = (v: string, pinned = false) => ({ version: v, sha256: 'a', source: 'a/b', tag: 't', installedAt: 'n', pinned })

test('sdk ranges', () => {
  assert.equal(satisfies(1, '>=1'), true)
  assert.equal(satisfies(0, '>=1'), false)
  assert.equal(satisfies(2, '>=1 <3'), true)
  assert.equal(satisfies(3, '>=1 <3'), false)
  assert.equal(satisfies(2, '=2'), true)
  assert.equal(satisfies(5, '*'), true)
  assert.equal(satisfies(1, '>1'), false)
  assert.equal(satisfies(1, '<=1'), true)
  assert.equal(satisfies(1, 'banana'), false)
  assert.equal(satisfies(1, ''), false)
})

test('level of an Ultimate version', () => {
  assert.equal(levelOf('2026.12.1', compat), 1)
  assert.equal(levelOf('2026.12.0', compat), 1)
  assert.equal(levelOf('2026.11.9', compat), 0)
  assert.equal(levelOf('2027.1.0', compat), 2)
  assert.equal(levelOf('2030.1.0', compat), 2)
})

test('chooses the newest version that fits the level', () => {
  const e = entry('x', [version('2.0.0', '>=2'), version('1.5.0', '>=1 <2'), version('1.0.0', '>=1')])
  assert.equal(chooseVersion(e, 1)?.version, '1.5.0')
  assert.equal(chooseVersion(e, 2)?.version, '2.0.0')
  assert.equal(chooseVersion(e, 0), null)
  assert.equal(chooseVersion(entry('y', [version('1.9.0', '>=1'), version('1.10.0', '>=1')]), 1)?.version, '1.10.0')
})

test('lock file round trip and bad file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mk-'))
  const path = join(dir, 'lock.json')
  assert.deepEqual(readLock(path), { version: 1, extensions: {} })
  const lock: Lock = { version: 1, extensions: { x: own('1.0.0') } }
  writeFileSync(path, lockText(lock))
  assert.deepEqual(readLock(path), lock)
  writeFileSync(path, '{"version":2}')
  assert.throws(() => readLock(path), /not a version 1 lock/)
})

test('sha256 mismatch is refused', () => {
  const bytes = new TextEncoder().encode('hello')
  const sha = sha256Of(bytes)
  assert.equal(checkSha(bytes, sha), sha)
  assert.equal(checkSha(bytes, sha.toUpperCase()), sha)
  assert.throws(() => checkSha(bytes, 'b'.repeat(64)), /does not match the catalogue/)
})

test('built-in ids and folders the lock does not own are refused', () => {
  const lock: Lock = { version: 1, extensions: { mine: own('1.0.0') } }
  const builtIns = new Set(['goal', 'models'])
  assert.throws(() => checkTarget('goal', builtIns, lock, false), /built-in/)
  assert.throws(() => checkTarget('handmade', builtIns, lock, true), /was not installed by the marketplace/)
  assert.throws(() => checkTarget('../evil', builtIns, lock, false), /not a valid/)
  checkTarget('mine', builtIns, lock, true)
  checkTarget('fresh', builtIns, lock, false)
})

test('unsafe archives are refused', () => {
  checkArchiveEntries('x', [{ name: 'x/', type: 'd' }, { name: 'x/ultimate.json', type: '-' }])
  checkArchiveEntries('x', [{ name: './x/a', type: '-' }])
  assert.throws(() => checkArchiveEntries('x', [{ name: '/etc/passwd', type: '-' }]), /absolute/)
  assert.throws(() => checkArchiveEntries('x', [{ name: 'x/../../y', type: '-' }]), /\.\./)
  assert.throws(() => checkArchiveEntries('x', [{ name: 'x/link', type: 'l' }]), /link/)
  assert.throws(() => checkArchiveEntries('x', [{ name: 'x/hard', type: 'h' }]), /link/)
  assert.throws(() => checkArchiveEntries('x', [{ name: 'other/a', type: '-' }]), /only the folder x\//)
  assert.throws(() => checkArchiveEntries('x', [{ name: 'a', type: '-' }]), /only the folder x\//)
  assert.throws(() => checkArchiveEntries('x', []), /empty/)
})

test('manifest must match id and version', () => {
  checkManifest('{"id":"x","version":"1.0.0"}', 'x', '1.0.0')
  assert.throws(() => checkManifest('{"id":"y","version":"1.0.0"}', 'x', '1.0.0'), /not "x"/)
  assert.throws(() => checkManifest('{"id":"x","version":"1.0.1"}', 'x', '1.0.0'), /not "1.0.0"/)
  assert.throws(() => checkManifest('', 'x', '1.0.0'), /missing/)
})

test('updates skip pins, current and incompatible versions', () => {
  const catalogue: Catalogue = {
    schema: 1,
    generatedAt: '',
    compat,
    extensions: [
      entry('a', [version('1.1.0', '>=1'), version('1.0.0', '>=1')]),
      entry('b', [version('2.0.0', '>=1')]),
      entry('c', [version('1.0.0', '>=1')]),
      entry('d', [version('3.0.0', '>=2'), version('1.0.0', '>=1')]),
      entry('e', [version('9.0.0', '>=1')]),
    ],
  }
  const lock: Lock = { version: 1, extensions: { a: own('1.0.0'), b: own('1.0.0', true), c: own('1.0.0'), d: own('1.0.0') } }
  assert.deepEqual(selectUpdates(catalogue, lock, 1).map((u) => `${u.id}:${u.to.version}`), ['a:1.1.0'])
  assert.deepEqual(selectUpdates(catalogue, lock, 2).map((u) => u.id), ['a', 'd'])
})

test('a blocked extension is never an update', () => {
  const catalogue: Catalogue = {
    schema: 1,
    generatedAt: '',
    compat,
    extensions: [entry('a', [version('1.1.0', '>=1')]), entry('b', [version('1.1.0', '>=1')])],
  }
  const lock: Lock = { version: 1, extensions: { a: own('1.0.0'), b: own('1.0.0') } }
  const block = (type: BlockEntry['type'], value: string): BlockEntry => ({ type, value, reason: 'r', note: 'n', blockedAt: 'd' })
  assert.deepEqual(selectUpdates(catalogue, lock, 1, [block('id', 'a')]).map((u) => u.id), ['b'])
  assert.deepEqual(selectUpdates(catalogue, lock, 1, [block('owner', 'A')]).map((u) => u.id), [])
})

test('stats beside the catalogue', () => {
  assert.equal(statsSource('https://x.dev/catalogue/v1.json'), 'https://x.dev/stats.json')
  assert.equal(statsSource('/tmp/c/catalogue/v1.json'), '/tmp/c/stats.json')
  assert.equal(statsSource('file:///tmp/c/v1.json'), 'file:///tmp/c/stats.json')
})

test('compat badges', () => {
  const report = {
    generatedAt: '',
    release: { tag: 'v2026.12.1', level: 2 },
    extensions: {
      a: { version: '1.0.0', state: 'works' as const },
      b: { version: '1.0.0', state: 'broken-main' as 'works' },
      c: { version: '1.0.0', state: 'broken-release' as const },
    },
  }
  assert.deepEqual(badgeOf(report, 'a', true), { label: 'Works with 2026.12', tone: 'success', state: 'works' })
  // An old compat.json with broken-main reads as works.
  assert.equal(badgeOf(readCompat(report), 'b', true).label, 'Works with 2026.12')
  assert.equal(badgeOf(report, 'c', true).tone, 'danger')
  assert.deepEqual(badgeOf(report, 'd', true, 'v2026.12.1'), { label: 'Works with 2026.12', tone: 'success', state: 'unchecked' })
  assert.equal(badgeOf(null, 'd', false).label, 'Not compatible')
  assert.equal(compatSource('https://x.dev/catalogue/v1.json'), 'https://x.dev/compat.json')
})

test('blockOf matches id, repo in any case and owner', () => {
  const list: BlockEntry[] = [
    { type: 'id', value: 'evil-ext', reason: 'malware', note: 'n', issue: 'u', blockedAt: '2026-12-16' },
    { type: 'repo', value: 'Bad/Repo', reason: 'policy', note: 'n', blockedAt: '2026-12-16' },
    { type: 'owner', value: 'Villain', reason: 'request', note: 'n', blockedAt: '2026-12-16' },
  ]
  assert.deepEqual(blockOf(list, 'evil-ext', 'a/b'), { reason: 'malware', note: 'n', issue: 'u', blockedAt: '2026-12-16' })
  assert.equal(blockOf(list, 'x-ext', 'bad/repo')?.reason, 'policy')
  assert.equal(blockOf(list, 'x-ext', 'VILLAIN/anything')?.reason, 'request')
  assert.equal(blockOf(list, 'x-ext', 'good/repo'), null)
  assert.equal(blockOf(list, 'x-ext', 'villain-two/repo'), null)
})

test('blockedSource sits beside stats.json', () => {
  assert.equal(blockedSource('https://x.dev/catalogue/v1.json'), 'https://x.dev/blocked.json')
  assert.equal(blockedSource('/tmp/c/catalogue.json'), '/tmp/c/blocked.json')
})

test('the count setting write keeps other keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mk-'))
  const path = join(dir, 'sub', 'settings.json')
  assert.equal(readCountSetting(path), null)
  writeCountSetting(path, true)
  assert.equal(readCountSetting(path), true)
  writeFileSync(path, JSON.stringify({ theme: 'dark', marketplace: { catalogue: 'c' } }))
  assert.equal(readCountSetting(path), null)
  writeCountSetting(path, false)
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { theme: 'dark', marketplace: { catalogue: 'c', countInstalls: false } })
  assert.equal(readCountSetting(path), false)
})

test('other authors: a clash installs the archive folder under its catalogue id; an inferred entry has no manifest', () => {
  assert.equal(archiveFolder({ id: 'bob-hello', folder: 'hello' }), 'hello')
  assert.equal(archiveFolder({ id: 'hello' }), 'hello')
  checkManifest('', 'hello', '1.0.0', true)
  assert.throws(() => checkManifest('', 'hello', '1.0.0'), /missing/)
  checkManifest('{"id":"hello","version":"1.0.0"}', 'hello', '1.0.0', true)
})

test('a clash installs into its own folder name, and only one of two same-named extensions at a time', () => {
  const none = new Set<string>()
  const lock = { version: 1 as const, extensions: { hello: { version: '1.0.0', sha256: 'x', source: 'ann/exts', tag: 'hello/v1.0.0', installedAt: '', pinned: false } } }
  assert.throws(() => checkTarget('bob-hello', none, lock, true, 'hello'), /holds hello, another extension with the same name/)
  checkTarget('hello', none, lock, true)
  const bobs = { version: 1 as const, extensions: { 'bob-hello': { ...lock.extensions.hello, source: 'bob/dotfiles', folder: 'hello' } } }
  checkTarget('bob-hello', none, bobs, true, 'hello')
  assert.throws(() => checkTarget('hello', none, bobs, true), /holds bob-hello/)
  assert.equal(lockFolder(bobs, 'bob-hello'), 'hello')
  assert.throws(() => checkTarget('bob-agent', new Set(['agent']), { version: 1, extensions: {} }, false, 'agent'), /built-in/)
})

test('remotesName matches a fork in https and ssh remote URLs', () => {
  assert.equal(remotesName(['https://github.com/Foo/Ultimate.git'], 'foo/ultimate'), true)
  assert.equal(remotesName(['git@github.com:foo/ultimate.git'], 'Foo/Ultimate'), true)
  assert.equal(remotesName(['https://github.com/foo/ultimate'], 'foo/ultimate'), true)
  assert.equal(remotesName(['https://github.com/other/x.git', 'ssh://git@github.com/foo/ultimate.git'], 'foo/ultimate'), true)
  assert.equal(remotesName(['https://github.com/foo/ultimate-x.git'], 'foo/ultimate'), false)
  assert.equal(remotesName(['https://github.com/bar/foo/ultimate.git'], 'foo/ultimate'), false)
  assert.equal(remotesName([], 'foo/ultimate'), false)
})
