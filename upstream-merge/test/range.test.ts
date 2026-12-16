import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { gitIn, handover } from '../range.ts'

const dirs: string[] = []
after(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))))

/** A fork with one commit of its own (`fork`), and an upstream branch (`up`) with `changes` on the shared base. */
async function range(changes: Record<string, string | null>, ours: Record<string, string> = { 'ours.txt': 'ours' }) {
  const dir = await mkdtemp(join(tmpdir(), 'upstream-merge-'))
  dirs.push(dir)
  const git = gitIn(dir)
  const write = async (files: Record<string, string | null>) => {
    for (const [path, body] of Object.entries(files)) {
      if (body === null) await git('rm', '-rq', path)
      else {
        await mkdir(dirname(join(dir, path)), { recursive: true })
        await writeFile(join(dir, path), body)
      }
    }
    await git('add', '-A')
    await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'change')
  }
  await git('init', '-qb', 'main')
  await write({ 'a.txt': 'base\n', 'package.json': '{\n"dependencies":{"@earendil-works/pi-durable":"1.0.0"},\n"x":0\n}\n', 'extensions/old/server.ts': 'x', 'extensions/kept/server.ts': 'x' })
  await git('branch', 'up')
  await write(ours)
  await git('switch', '-q', 'up')
  await write(changes)
  await git('switch', '-q', 'main')
  return handover(git, await git('rev-parse', 'main'), await git('rev-parse', 'up'))
}

test('a clean range of ordinary files needs no agent', async () => {
  assert.deepEqual(await range({ 'agents/x.md': 'new', 'extensions/kept/server.ts': 'y' }), [])
})

test('a predicted conflict goes to @ultimate and names the file', async () => {
  const reasons = await range({ 'a.txt': 'theirs\n' }, { 'a.txt': 'ours\n' })
  assert.equal(reasons.length, 1)
  assert.match(reasons[0]!, /conflict in 1 file: a\.txt/)
})

test('a migration guide, a Pi pin, a deleted extension, bin/ and web/ each go to @ultimate', async () => {
  const reasons = await range({
    'migrations/2026-12-x.md': 'guide',
    'migrations/README.md': 'index',
    'package.json': '{\n"dependencies":{"@earendil-works/pi-durable":"1.0.1"},\n"x":0\n}\n',
    'extensions/old': null,
    'bin/ultimate.ts': 'x',
    'web/src/sdk/solid.ts': 'x',
  })
  assert.deepEqual(
    reasons.map((reason) => reason.split(':')[0]),
    ['a migration guide', 'a Pi change (@earendil-works pins or patches/)', 'a deleted extension', 'a supervisor change in bin/', 'a web core or extension SDK change personal extensions build on'],
  )
  assert.match(reasons[0]!, /2026-12-x\.md$/)
})

test('a package.json change without a Pi pin and a patches/ file are told apart', async () => {
  assert.deepEqual(await range({ 'package.json': '{\n"dependencies":{"@earendil-works/pi-durable":"1.0.0"},\n"x":1\n}\n' }), [])
  assert.equal((await range({ 'patches/pi.patch': 'x' })).length, 1)
})
