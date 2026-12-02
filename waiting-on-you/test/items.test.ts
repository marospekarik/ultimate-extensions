import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSince, owedServers, owedTodos, rowOf } from '../items.ts'

test('only servers waiting on a sign-in or a missing secret are owed, never one that is off', () => {
  const owed = owedServers([
    { name: 'tldraw', state: 'needs-sign-in' },
    { name: 'runpod', state: 'connected' },
    { name: 'diffui', state: 'off', missing: 'DIFFUI_API_KEY' },
    { name: 'cloudflare', state: 'failed', missing: 'CLOUDFLARE_API_TOKEN' },
    { name: 'linear', state: 'connecting', signingIn: true },
  ])
  assert.deepEqual(
    owed.map((item) => [item.key, item.kind]),
    [
      ['mcp:tldraw', 'sign-in'],
      ['mcp:cloudflare', 'key'],
      ['mcp:linear', 'sign-in'],
    ],
  )
  assert.equal(rowOf(owed[1]!, 5).title, 'Add `CLOUDFLARE_API_TOKEN` for the **cloudflare** MCP server')
})

test('open user to-dos are one row, aged by the oldest; done ones and @ultimate’s are left out', () => {
  const owed = owedTodos([
    { id: 1, text: 'Set up the CT', owner: 'user', at: 300 },
    { id: 2, text: 'Fix fonts', owner: 'ultimate', at: 100 },
    { id: 3, text: 'Old', owner: 'user', at: 50, done: 400 },
    { id: 4, text: 'Try push', owner: 'user', at: 200 },
  ])
  assert.equal(owed.length, 1)
  assert.deepEqual(rowOf(owed[0]!, 999), { key: 'todos', at: 200, tag: 'to-do', title: '2 open to-dos for you', gist: 'Set up the CT' })
  assert.deepEqual(owedTodos([{ id: 3, text: 'Old', owner: 'user', at: 50, done: 400 }]), [])
})

test('first-seen times keep, stamp and drop, and report no change as undefined', () => {
  assert.deepEqual(nextSince({ 'mcp:a': 1, 'mcp:b': 2 }, ['mcp:a', 'mcp:c'], 9), { 'mcp:a': 1, 'mcp:c': 9 })
  assert.equal(nextSince({ 'mcp:a': 1 }, ['mcp:a'], 9), undefined)
  assert.deepEqual(nextSince({ 'mcp:a': 1 }, [], 9), {})
})
