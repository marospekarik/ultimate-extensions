import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeConcepts } from '../concepts.ts'

const big = Buffer.alloc(3 * 1024 * 1024, 7).toString('base64')

test('concepts are saved as files and each call is logged with its cost, even a refused one', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'concepts-'))
  const logDir = join(cwd, 'log')
  let calls = 0
  const fake = (async () =>
    ++calls === 2
      ? Response.json({ error: { message: 'Billing hard limit has been reached' } }, { status: 400 })
      : Response.json({ data: [{ b64_json: big }], usage: { input_tokens: 100, output_tokens: 1000 } })) as never
  const result = await makeConcepts(
    { prompts: ['a', 'b', 'c'], name: 'home' },
    { cwd, logDir, apiKey: 'k', fetch: fake },
  )
  assert.deepEqual((await readdir(join(cwd, '.ultimate/design/concepts'))).sort(), ['home-1.jpg', 'home-3.jpg'])
  assert.equal((await readFile(join(cwd, '.ultimate/design/concepts/home-1.jpg'))).length, 3 * 1024 * 1024)
  assert.equal(result.images.length, 2)
  assert.match(result.text, /Concept 2: OpenAI 400: Billing hard limit/)
  const [log] = await readdir(logDir)
  const lines = (await readFile(join(logDir, log), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(lines.length, 3)
  assert.deepEqual(
    lines.map((l) => [l.model, l.size, l.quality, l.cost]).sort(),
    [
      ['gpt-image-2.6-flare', '1024x1024', 'medium', 0],
      ['gpt-image-2.6-flare', '1024x1024', 'medium', 0.0305],
      ['gpt-image-2.6-flare', '1024x1024', 'medium', 0.0305],
    ],
  )
})
