const API = 'https://api.openai.com/v1'
const TEXT_INPUT = 5
const IMAGE_INPUT = 8
const IMAGE_OUTPUT = 30

export const KEY = 'OPENAI_API_KEY'
export const missingKey = `Missing ${KEY}. Add it in the Secrets panel (⌘K → Secrets).`

type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
type Model = { id: string; api: string; provider: string }
type Options = {
  apiKey?: string
  size?: string
  signal?: AbortSignal
  fetch?: typeof fetch
  metadata?: Record<string, unknown>
}
type Body = {
  data?: { b64_json?: string }[]
  usage?: {
    input_tokens?: number
    output_tokens?: number
    input_tokens_details?: { text_tokens?: number; image_tokens?: number }
  }
  error?: { message?: string }
}

const extension = (mime: string) => mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'

function request(model: Model, input: Block[], options: Options): {
  url: string
  headers: Record<string, string>
  body: string | FormData
} {
  const prompt = input
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n\n')
    .trim()
  if (!prompt) throw new Error('Image generation needs a text prompt')
  const images = input.flatMap((block) => (block.type === 'image' ? [block] : []))
  const fields = {
    model: model.id,
    prompt,
    ...(options.size ? { size: options.size } : {}),
    ...(typeof options.metadata?.quality === 'string' ? { quality: options.metadata.quality } : {}),
    ...(typeof options.metadata?.output_format === 'string'
      ? { output_format: options.metadata.output_format }
      : {}),
  }
  if (!images.length)
    return {
      url: `${API}/images/generations`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields),
    }
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  images.forEach((image, index) =>
    form.append(
      'image[]',
      new Blob([Buffer.from(image.data, 'base64')], { type: image.mimeType }),
      `input-${index}.${extension(image.mimeType)}`,
    ),
  )
  return { url: `${API}/images/edits`, headers: {}, body: form }
}

function usageOf(body: Body) {
  const usage = body.usage
  if (!usage) return undefined
  const text = usage.input_tokens_details?.text_tokens ?? usage.input_tokens ?? 0
  const image = usage.input_tokens_details?.image_tokens ?? 0
  const output = usage.output_tokens ?? 0
  const input = (text * TEXT_INPUT + image * IMAGE_INPUT) / 1e6
  const out = (output * IMAGE_OUTPUT) / 1e6
  return {
    input: text + image,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    imageOutput: output,
    totalTokens: text + image + output,
    cost: { input, output: out, cacheRead: 0, cacheWrite: 0, total: input + out },
  }
}

export async function generateImages(
  model: Model,
  context: { input: Block[] },
  options: Options = {},
) {
  const result = {
    api: model.api,
    provider: model.provider,
    model: model.id,
    output: [] as Block[],
    stopReason: 'stop' as 'stop' | 'error' | 'aborted',
    timestamp: Date.now(),
    usage: undefined as ReturnType<typeof usageOf>,
    errorMessage: undefined as string | undefined,
  }
  try {
    if (!options.apiKey) throw new Error(missingKey)
    const { url, headers, body } = request(model, context.input, options)
    const response = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.apiKey}`, ...headers },
      body,
      signal: options.signal,
    })
    const parsed = (await response.json()) as Body
    if (!response.ok)
      throw new Error(`OpenAI ${response.status}: ${parsed.error?.message ?? 'request failed'}`)
    result.usage = usageOf(parsed)
    const format = options.metadata?.output_format
    const mimeType = format === 'jpeg' || format === 'webp' ? `image/${format}` : 'image/png'
    for (const item of parsed.data ?? [])
      if (item.b64_json) result.output.push({ type: 'image', data: item.b64_json, mimeType })
    if (!result.output.length) throw new Error('OpenAI returned no images')
  } catch (error) {
    result.stopReason = options.signal?.aborted ? 'aborted' : 'error'
    result.errorMessage = error instanceof Error ? error.message : String(error)
  }
  return result
}
