import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { createProvider } from '@earendil-works/pi-ai/models'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { arr, obj, opt, str } from '@earendil-works/pi-schema'
import { makeConcepts } from './concepts.ts'
import { generateImages, KEY } from './images.ts'

const PROVIDER = 'openai-images'
const API = 'openai-images'

export const secrets = [
  {
    name: KEY,
    description: 'OpenAI API key, used only for image generation (openai-images/*)',
    url: 'https://platform.openai.com/api-keys',
  },
]

type Host = {
  userHome: string
  modelRuntime: {
    registerNativeProvider(provider: never): void
    unregisterProvider(id: string): void
    getRegisteredNativeProvider(id: string): unknown
  }
  onClose(run: () => Promise<void>): void
}

async function readKey(userHome: string): Promise<string | undefined> {
  let file
  try {
    file = await open(join(userHome, '.ultimate/secrets.json'), constants.O_RDONLY | constants.O_NOFOLLOW)
  } catch {
    return undefined
  }
  try {
    if ((await file.stat()).mode & 0o077) return undefined
    const value = (JSON.parse(await file.readFile('utf8')) as { secrets?: Record<string, { value?: unknown }> })
      .secrets?.[KEY]?.value
    return typeof value === 'string' && value ? value : undefined
  } finally {
    await file.close()
  }
}

const cost = { input: 5, output: 30, imageOutput: 30, cacheRead: 1.25, cacheWrite: 0 }
const model = (id: string, name: string) => ({
  type: 'image' as const,
  id,
  name,
  api: API,
  provider: PROVIDER,
  baseUrl: 'https://api.openai.com/v1',
  input: ['text', 'image'] as ('text' | 'image')[],
  output: ['image'] as ('text' | 'image')[],
  cost,
})

export default function openaiImages(host: Host) {
  const provider = createProvider({
    id: PROVIDER,
    name: 'OpenAI Images',
    baseUrl: 'https://api.openai.com/v1',
    auth: {
      apiKey: {
        name: 'OpenAI API key (Ultimate Secrets)',
        async resolve({ credential }) {
          const key = credential?.key ?? (await readKey(host.userHome))
          return key ? { auth: { apiKey: key }, source: 'Ultimate Secrets' } : undefined
        },
      },
    },
    models: [
      model('gpt-image-2.6-flare', 'GPT Image 2.6 Flare'),
      model('gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'),
      model('gpt-image-2', 'GPT Image 2'),
    ],
    images: { [API]: { generateImages: generateImages as never } },
  })
  host.modelRuntime.registerNativeProvider(provider as never)
  host.onClose(async () => {
    if (host.modelRuntime.getRegisteredNativeProvider(PROVIDER) === provider)
      host.modelRuntime.unregisterProvider(PROVIDER)
  })
  const generateImage = defineTool({
    name: 'generate_image',
    description:
      'Make 1 to 3 design concepts with gpt-image, one per prompt, in parallel. Saves each as <cwd>/.ultimate/design/concepts/<name>-<n>.jpg, returns the images, and logs the cost of each call to ~/.ultimate/openai-images/usage-<month>.jsonl. The concept-images skill says when and how to use it.',
    parameters: obj({
      prompts: arr(str({ minLength: 1 }), { minItems: 1, maxItems: 3, description: 'One full prompt per concept' }),
      name: str({ pattern: '^[a-z0-9][a-z0-9-]*$', description: 'File name stem, like `settings-redesign`' }),
      references: opt(arr(str(), { maxItems: 4, description: 'Reference image paths, relative to cwd (the Image style ones)' })),
      model: opt(str({ description: 'gpt-image-2.6-flare (default), gpt-image-2.6-sunburst or gpt-image-2' })),
      size: opt(str({ description: '1024x1024 (default), 1536x1024 (wide) or 1024x1536 (tall, phone)' })),
      quality: opt(str({ description: 'low, medium (default) or high' })),
    }),
    async execute(args, api, context) {
      if (!api.env) throw new Error('No execution environment is configured')
      const { text, images } = await makeConcepts(args, {
        cwd: api.env.cwd,
        logDir: join(host.userHome, '.ultimate/openai-images'),
        apiKey: await readKey(host.userHome),
        signal: context?.abortSignal,
      })
      return { output: [{ type: 'text' as const, text }, ...images] }
    },
  })
  return defineExtension({ name: 'openai-images', tools: [generateImage] })
}
