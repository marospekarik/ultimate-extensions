import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSince, owedServers, rowOf } from '../items.ts'

test('only servers missing a secret are owed', () => {
  const owed = owedServers([
    { name: 'runpod', state: 'connected' },
    { name: 'cloudflare', state: 'failed', missing: 'CLOUDFLARE_API_TOKEN' },
    { name: 'linear', state: 'connecting' },
  ])
  assert.deepEqual(owed.map((item) => item.key), ['mcp:cloudflare'])
  assert.equal(rowOf(owed[0]!, 5).title, 'Add `CLOUDFLARE_API_TOKEN` for the **cloudflare** MCP server')
})

test('first-seen times keep, stamp and drop, and report no change as undefined', () => {
  assert.deepEqual(nextSince({ 'mcp:a': 1, 'mcp:b': 2 }, ['mcp:a', 'mcp:c'], 9), { 'mcp:a': 1, 'mcp:c': 9 })
  assert.equal(nextSince({ 'mcp:a': 1 }, ['mcp:a'], 9), undefined)
  assert.deepEqual(nextSince({ 'mcp:a': 1 }, [], 9), {})
})
