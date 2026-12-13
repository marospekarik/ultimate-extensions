import { defineExtension } from '@earendil-works/pi-durable'
import { secretsAuthContext } from '@/../../lib/secrets.ts'
import { MODEL, setup } from './setup.ts'

export default defineExtension({ name: 'talk' })

const SECRET = 'GEMINI_API_KEY'
const URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens'
const LIMITS =
  'Gemini free-tier limit reached (65,000 tokens per minute for gemini-4-live). Wait a minute and start Talk again.'

type Host = { userHome: string }
const key = (host: Host) => secretsAuthContext(host.userHome).env(SECRET)

export const actions = {

  async token(_args: unknown, { host }: { host: Host }) {
    const apiKey = await key(host)
    if (!apiKey) throw new Error(`Talk needs ${SECRET} in ⌘K → Secrets`)
    const now = Date.now()
    const response = await fetch(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
        bidiGenerateContentSetup: setup(),
      }),
    })
    const body = await response.text()
    if (response.status === 429) throw new Error(LIMITS)
    if (!response.ok)
      throw new Error(
        `Gemini token: HTTP ${response.status}: ${/"message":\s*"([^"]*)"/.exec(body)?.[1] ?? body.slice(0, 200)}`,
      )
    const { name } = JSON.parse(body) as { name?: string }
    if (!name) throw new Error('Gemini token: the answer has no token')
    return { token: name, setup: { ...setup(), model: `models/${MODEL}` } }
  },
}
