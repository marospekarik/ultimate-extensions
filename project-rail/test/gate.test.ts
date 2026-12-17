import assert from 'node:assert/strict'
import { test } from 'node:test'
import { personOnly } from '../gate.ts'

test('only a person may stop or start a project server', () => {
  assert.doesNotThrow(() => personOnly({ by: { source: 'person' } }))
  assert.throws(() => personOnly({ by: { source: 'agent' } }), /Only the user/)
  assert.throws(() => personOnly({ by: { source: 'app' } }), /Only the user/)
})
