import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pendingItems, rowOf } from '../items.ts'
import type { SecretRequest } from '../types.ts'

const request = (id: string, state: SecretRequest['state'] = 'pending'): SecretRequest => ({
  id,
  conversation: 7,
  call: `call-${id}`,
  purpose: `Needed for ${id}`,
  path: `/home/me/${id}/.env`,
  fields: [{ name: 'API_KEY' }, { name: 'API_SECRET', description: 'from the console' }],
  state,
  at: 1000,
})

test('only this project’s pending requests become Inbox items', () => {
  const items = pendingItems([request('a'), request('b', 'saved'), request('c', 'cancelled')])
  assert.deepEqual(items.map((item) => item.id), ['a'])
})

test('a row carries names, purpose and age, and nothing else', () => {
  assert.deepEqual(rowOf(request('a')), {
    key: 'secret:a',
    at: 1000,
    tag: 'key',
    title: 'Needed for a',
    gist: 'API_KEY, API_SECRET',
  })
})
