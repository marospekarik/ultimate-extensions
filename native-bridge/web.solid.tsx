/** @jsxImportSource @solidjs/web */
import { createEffect, onSettled } from 'solid-js'
import {
  api,
  defineWebExtension,
  insertIntoComposer,
  ROOT,
  showSurface,
  switchConversation,
  useDocOf,
  writingAs,
} from '@/sdk/solid'
import { parseConversationId } from '@/../../lib/ids.shared.ts'
import { inApp, native } from './native.ts'
import type { NativeShare } from './native.ts'
import { ClosedDoc, KeyAction, PresentAction, StandingAction, SubscribeAction } from './refs.ts'
import type { Subscription } from './refs.ts'

const HEARTBEAT_MS = 10_000
const warn = (what: string) => (error: unknown) => console.warn(what, error)
const app = <T,>(write: () => T) => writingAs('app', write)

async function register() {
  const { key } = await app(() => api.action(KeyAction, null))
  const json = (await native.pushSubscription()) ?? (await native.pushSubscribe(key))
  const subscription: Subscription = { ...(json as Omit<Subscription, 'origin'>), origin: location.origin }
  await app(() => api.action(SubscribeAction, { subscription }))
  const report = (visible: boolean) =>
    app(() => api.action(PresentAction, { endpoint: subscription.endpoint, visible })).catch(warn('Push presence'))
  const tick = () => {
    if (document.visibilityState === 'visible') void report(true)
  }
  tick()
  setInterval(tick, HEARTBEAT_MS)
  document.addEventListener('visibilitychange', () => void report(document.visibilityState === 'visible'))
}

const distinct = ({ title, text, url }: NativeShare) =>
  [title, text, url]
    .filter((part, i, all) => part && all.indexOf(part) === i && !all.some((other) => other !== part && other.includes(part)))
    .join('\n')

async function receive() {
  const share = await native.takeShare()
  const url = new URL(location.href)
  url.searchParams.delete('share')
  history.replaceState(history.state, '', url)
  if (!share) throw new Error('The shared content is gone')
  const files = await Promise.all(
    share.files.map(async ({ name, type, path }) => {
      const blob = await (await fetch(path)).blob()
      return new File([blob], name || 'shared', { type: type || blob.type })
    }),
  )
  const conversation = await app(() => api.action(StandingAction, { name: 'ultimate' }))
  showSurface('agent')
  switchConversation(parseConversationId(conversation))
  const text = distinct(share)
  if (text) insertIntoComposer(parseConversationId(conversation), text)
  if (!files.length) return
  const until = Date.now() + 10_000
  while (!document.querySelector(`textarea[data-conversation="${conversation}"]`)) {
    if (Date.now() > until) throw new Error('The composer did not show')
    await new Promise(requestAnimationFrame)
  }
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  document.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }))
}

const shared = new URLSearchParams(location.search).get('share') === 'native'

function NativeBridge() {
  const closed = useDocOf(() => ROOT, ClosedDoc)
  createEffect(
    () => closed()?.tags.join('\n'),
    (tags) => {
      if (tags) native.closeNotifications(tags.split('\n')).catch(warn('Closing notifications'))
    },
  )
  onSettled(() => {
    native
      .info()
      .then(({ capabilities }) => {
        if (capabilities.includes('push')) register().catch(warn('Push registration'))
        if (shared && capabilities.includes('share')) receive().catch(warn('Shared content'))
      })
      .catch(warn('Native app'))
  })
  return null
}

export default defineWebExtension({ slots: { overlay: inApp ? [NativeBridge] : [] } })
