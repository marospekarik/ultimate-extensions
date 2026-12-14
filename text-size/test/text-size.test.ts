import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deviceClass } from '../device.ts'
import { readSizes, writeSize } from '../store.ts'

test('device class: coarse pointer splits at the breakpoint, fine pointer is desktop', () => {
  assert.equal(deviceClass(true, false), 'phone')
  assert.equal(deviceClass(true, true), 'tablet')
  assert.equal(deviceClass(false, true), 'desktop')
  assert.equal(deviceClass(false, false), 'desktop')
})

test('sizes are kept per device class and reset to null', async () => {
  const userHome = await mkdtemp(join(tmpdir(), 'text-size-'))
  assert.deepEqual(await readSizes(userHome), { phone: null, tablet: null, desktop: null })
  await writeSize(userHome, 'phone', 19)
  await writeSize(userHome, 'desktop', 15)
  await writeSize(userHome, 'desktop', null)
  const expected = { phone: 19, tablet: null, desktop: null }
  assert.deepEqual(await readSizes(userHome), expected)
  assert.deepEqual(JSON.parse(await readFile(join(userHome, '.ultimate/text-size.json'), 'utf8')), expected)
  await assert.rejects(writeSize(userHome, 'phone', 40))
})
