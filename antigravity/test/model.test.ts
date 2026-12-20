import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { configure } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '@/../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '@/../../test/helpers.ts'
import { AntigravityResultEntry } from '../refs.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const here = dirname(fileURLToPath(import.meta.url))
let directory: string
let project: string
let server: Server | undefined

beforeEach(async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', join(here, 'fake-agy.mjs'))
  directory = await temp('ultimate-antigravity-model-')
  project = join(directory, 'project')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(
    join(project, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp', 'antigravity'] } }),
  )
  const extensions = join(directory, '.ultimate/extensions')
  await mkdir(extensions, { recursive: true })
  for (const name of ['acp', 'antigravity'])
    await symlink(resolve(here, '../..', name), join(extensions, name))
})
afterEach(async () => {
  await server?.close()
  server = undefined
  vi.unstubAllEnvs()
  await removeTemp(directory)
})

async function delegate(args: object) {
  server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    home: join(directory, 'home'),
    userHome: directory,
  })
  const reply: FauxResponseFactory = (request) => {
    const last = request.messages.at(-1)
    return last?.role === 'user' && last.content === 'Delegate'
      ? fauxAssistantMessage([fauxToolCall('antigravity', args)], { stopReason: 'toolUse' })
      : fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses(Array.from({ length: 5 }, () => reply))
  const id = (await post(server, '/api/conversations', { cwd: project })).data.id as ConversationId
  const tool = (await server.root.agent(context)).deferred.find(
    (one) => one.name === 'antigravity',
  )!
  await server.harness.commit((tx) => configure(tx, id, { modelTools: { add: [tool] } }), context)
  const handle = (await server.harness.conversation(id, context))!
  await (await handle.submit({ type: 'input', content: 'Delegate' }, context)).wait(context)
  const result = async () =>
    (await handle.context(context)).entries.find((entry) => AntigravityResultEntry.is(entry))
  await until(async () => (await result()) !== undefined)
  return (await result())!.data
}

it('starts agy on the model the caller names', async () => {
  expect(await delegate({ task: 'Say hi', model: 'gemini-4-neon-high' })).toMatchObject({
    status: 'SUCCESS',
    response: 'gemini-4-neon-high answered: Say hi',
  })
})

it('fails an unknown model with a pointer to agy models', async () => {
  expect(await delegate({ task: 'Say hi', model: 'gemini-nope' })).toMatchObject({
    status: 'error',
    error: expect.stringContaining('Run `agy models`'),
  })
})
