import assert from 'node:assert/strict'
import test from 'node:test'
import { localAddress } from '../local-address.ts'

test('only the startup line supplies the local preview link', () => {
  const url = 'http://localhost:42123'
  const forma = 'Forma (mock providers): '
  assert.equal(localAddress(`debug http://localhost:9000\n${forma}${url}\nData: tmp`, forma), url)
  assert.equal(localAddress(`${forma}https://preview.example  (local: ${url})`, forma), url)
  for (const other of ['https://other.example', 'http://localhost:8080@other.example', 'http://localhost:65536'])
    assert.equal(localAddress(`${forma}${other}`, forma), undefined)
})

test('without a prefix, only a line that is just the address counts', () => {
  assert.equal(localAddress('listening on http://localhost:3000\nhttp://127.0.0.1:4000', ''), 'http://127.0.0.1:4000')
  assert.equal(localAddress('listening on http://localhost:3000', ''), undefined)
})
