import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { generateImages } from './images.ts'

type Image = { type: 'image'; data: string; mimeType: string }
export type ConceptArgs = {
  prompts: string[]
  name: string
  references?: string[]
  model?: string
  size?: string
  quality?: string
}

const mimeOf = (path: string) =>
  ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[
    extname(path).toLowerCase()
  ] ?? 'image/png'

export async function makeConcepts(
  args: ConceptArgs,
  options: { cwd: string; logDir: string; apiKey?: string; fetch?: typeof fetch; signal?: AbortSignal },
) {
  const model = { id: args.model ?? 'gpt-image-2.6-flare', api: 'openai-images', provider: 'openai-images' }
  const size = args.size ?? '1024x1024'
  const quality = args.quality ?? 'medium'
  const references: Image[] = await Promise.all(
    (args.references ?? []).map(async (path) => ({
      type: 'image' as const,
      data: (await readFile(resolve(options.cwd, path))).toString('base64'),
      mimeType: mimeOf(path),
    })),
  )
  const dir = join(options.cwd, '.ultimate/design/concepts')
  await mkdir(dir, { recursive: true })
  await mkdir(options.logDir, { recursive: true })
  const month = new Date().toISOString().slice(0, 7)
  const results = await Promise.all(
    args.prompts.map(async (prompt, index) => {
      const result = await generateImages(
        model,
        { input: [{ type: 'text', text: prompt }, ...references] },
        {
          apiKey: options.apiKey,
          size,
          metadata: { quality, output_format: 'jpeg' },
          fetch: options.fetch,
          signal: options.signal,
        },
      )
      const image = result.output.find((block) => block.type === 'image')
      const file = image ? join(dir, `${args.name}-${index + 1}.jpg`) : undefined
      if (image && file) await writeFile(file, Buffer.from(image.data, 'base64'))
      const cost = result.usage?.cost.total ?? 0
      await appendFile(
        join(options.logDir, `usage-${month}.jsonl`),
        `${JSON.stringify({ at: new Date().toISOString(), cwd: options.cwd, model: model.id, size, quality, cost, file, error: result.errorMessage })}\n`,
      )
      return { image, file, cost, error: result.errorMessage }
    }),
  )
  const errors = results.flatMap((r, i) => (r.error ? [`Concept ${i + 1}: ${r.error}`] : []))
  const saved = results.flatMap((r, i) => (r.file ? [`Concept ${i + 1}: ${r.file}`] : []))
  const total = results.reduce((sum, r) => sum + r.cost, 0)
  if (!saved.length)
    throw new Error(
      `No concept was made. ${errors.join('; ')}. When OpenAI refuses for the monthly cap or billing, say so on your card and build from code.`,
    )
  return {
    text: [...saved, ...errors, `Cost: $${total.toFixed(3)} (${model.id}, ${size}, ${quality})`].join('\n'),
    images: results.flatMap((r) => (r.image ? [r.image] : [])),
  }
}
