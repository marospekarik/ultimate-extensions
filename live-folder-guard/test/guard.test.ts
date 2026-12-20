import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inLiveFolder } from '../guard.ts'

test('refuses the live extensions folder and allows a worktree', () => {
  const home = '/home/u'
  assert.equal(inLiveFolder('/home/u/.ultimate/extensions/sync/server.ts', '/tmp', home), true)
  assert.equal(inLiveFolder('sync/server.ts', '/home/u/.ultimate/extensions', home), true)
  assert.equal(inLiveFolder('/home/u/.ultimate/worktrees/ext-x/sync/server.ts', '/tmp', home), false)
  assert.equal(inLiveFolder('/home/u/.ultimate/extensions-old/a.ts', '/tmp', home), false)
})
