type Port = {
  postMessage(message: string): void
  addEventListener(type: 'message', listener: (event: { data: string }) => void): void
}
export type NativeShare = { title: string; text: string; url: string; files: { name: string; type: string; path: string }[] }

const port = (globalThis as { UltimateNative?: Port }).UltimateNative
const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
let next = 1

port?.addEventListener('message', ({ data }) => {
  const answer = JSON.parse(data) as { id: number; result?: unknown; error?: string }
  const pending = waiting.get(answer.id)
  if (!pending) return
  waiting.delete(answer.id)
  if (answer.error === undefined) pending.resolve(answer.result)
  else pending.reject(new Error(answer.error))
})

function call<T>(name: string, args?: object) {
  if (!port) return Promise.reject(new Error('No native app'))
  const id = next++
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: (value) => resolve(value as T), reject })
    port.postMessage(JSON.stringify({ id, call: name, args }))
  })
}

export const inApp = port !== undefined
export const native = {
  info: () => call<{ capabilities: string[] }>('info'),
  pushSubscription: () => call<PushSubscriptionJSON | null>('pushSubscription'),
  pushSubscribe: (key: string) => call<PushSubscriptionJSON>('pushSubscribe', { key }),
  closeNotifications: (tags: string[]) => call<null>('closeNotifications', { tags }),
  takeShare: () => call<NativeShare | null>('takeShare'),
}
