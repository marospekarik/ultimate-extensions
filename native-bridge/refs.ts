import { actionRef, docRef } from '@/sdk/solid'

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string }; origin: string }

export const KeyAction = actionRef<null, { key: string }>('push', 'key')
export const SubscribeAction = actionRef<{ subscription: Subscription }, null>('push', 'subscribe')
export const PresentAction = actionRef<{ endpoint: string; visible: boolean }, null>('push', 'present')
export const ClosedDoc = docRef<{ tags: string[] }>('push.closed')
export const StandingAction = actionRef<{ name: string }, number>('subagents', 'standing')
