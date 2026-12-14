import assert from 'node:assert/strict'
import { test } from 'node:test'
import { candidates, stop, toMb } from '../freeup.ts'
import type { Run } from '../freeup.ts'

const calls: string[][] = []
const fake: Run = async (file, args) => {
  calls.push([file, ...args])
  if (file === 'ps') return ' 900 1 100 2048 sleep 5\n'
  if (file === 'docker' && args[0] === 'stats') return 'lora-pilot\t26.1GiB / 46GiB\nhoncho-api-1\t90MiB / 46GiB\n'
  if (file === 'systemctl' && args[1] === 'list-units') return 'ultimate@home-kiddo-Projects-hub.service loaded active\nultimate@home-kiddo-cv.service loaded active\n'
  if (file === 'systemctl' && args[1] === 'is-active') return args[2]!.startsWith('ultimate@') ? 'active\n' : 'inactive\n'
  if (file === 'systemctl' && args[1] === 'show') return '1048576\n'
  return ''
}

test('docker memory in GiB, MiB and KiB is read in megabytes', () => {
  assert.deepEqual([toMb('26.1GiB'), toMb('62.11MiB'), toMb('680KiB')], [26726, 62, 1])
})

test('the list leaves out the hub and Honcho', async () => {
  const ids = (await candidates(fake)).map((item) => item.id)
  assert.deepEqual(ids.sort(), ['docker:lora-pilot', 'svc:ultimate@home-kiddo-cv'])
})

test('an id that is not on the list or is on the never-list is refused and nothing runs', async () => {
  calls.length = 0
  const outcome = await stop(['docker:honcho-api-1', 'svc:ultimate', 'svc:ultimate@home-kiddo-Projects-hub', 'rm -rf /', 'docker:memos'], fake, '', 0)
  assert.equal(outcome.results.every((result) => !result.ok), true)
  assert.equal(calls.some((call) => (call[0] === 'docker' || call[0] === 'systemctl') && call.includes('stop')), false)
})

test('an id on the list is stopped', async () => {
  calls.length = 0
  const outcome = await stop(['docker:lora-pilot'], fake, '', 0)
  assert.equal(outcome.results[0]!.ok, true)
  assert.deepEqual(calls.at(-1), ['docker', 'stop', 'lora-pilot'])
})
