import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { createProvider } from '@earendil-works/pi-ai/models'
import { defineExtension } from '@earendil-works/pi-durable'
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
  return defineExtension({ name: 'openai-images' })
}
