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

test('own pending requests and other projects become Inbox items; settled ones and our own remote copy do not', () => {
  const items = pendingItems(
    [request('a'), request('b', 'saved'), request('c', 'cancelled')],
    [
      { project: 'forma.cam', current: true, requests: [request('a')] },
      { project: 'life', current: false, requests: [request('x')] },
    ],
  )
  assert.deepEqual(
    items.map((item) => [item.key, item.project, item.remote]),
    [
      ['secret:a', 'forma.cam', false],
      ['secret:life:x', 'life', true],
    ],
  )
})

test('a row carries names, purpose, project and age, and nothing else', () => {
  const [item] = pendingItems([request('a')], undefined)
  assert.deepEqual(rowOf(item!), {
    key: 'secret:a',
    at: 1000,
    tag: 'key',
    title: 'Needed for a',
    gist: 'this project · API_KEY, API_SECRET',
  })
})
