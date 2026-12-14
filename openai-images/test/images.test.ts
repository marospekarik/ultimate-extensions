import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateImages, missingKey } from '../images.ts'

const model = { id: 'gpt-image-2.6-flare', api: 'openai-images', provider: 'openai-images' }
const context = { input: [{ type: 'text' as const, text: 'a red square' }] }

test('a prompt goes in and an image block comes out with its cost', async () => {
  let seen: { url: string; body: unknown } | undefined
  const fake = (async (url: string, init: { body: string }) => {
    seen = { url, body: JSON.parse(init.body) }
    return Response.json({
      data: [{ b64_json: 'aGk=' }],
      usage: { input_tokens: 10, output_tokens: 100, input_tokens_details: { text_tokens: 10, image_tokens: 0 } },
    })
  }) as never
  const result = await generateImages(model, context, {
    apiKey: 'k',
    size: '1024x1024',
    metadata: { quality: 'low' },
    fetch: fake,
  })
  assert.equal(result.stopReason, 'stop')
  assert.deepEqual(result.output, [{ type: 'image', data: 'aGk=', mimeType: 'image/png' }])
  assert.equal(seen?.url, 'https://api.openai.com/v1/images/generations')
  assert.deepEqual(seen?.body, { model: model.id, prompt: 'a red square', size: '1024x1024', quality: 'low' })
  assert.ok(Math.abs((result.usage?.cost.total ?? 0) - 0.00305) < 1e-9)
})

test('a missing key names OPENAI_API_KEY and Secrets', async () => {
  const result = await generateImages(model, context, { fetch: (() => assert.fail('no call')) as never })
  assert.equal(result.stopReason, 'error')
  assert.equal(result.errorMessage, missingKey)
  assert.match(missingKey, /OPENAI_API_KEY.*Secrets/)
})
