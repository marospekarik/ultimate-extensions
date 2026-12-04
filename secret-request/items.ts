import type { SecretRequest } from './types.ts'

export const names = (item: SecretRequest) => item.fields.map((field) => field.name).join(', ')

/** This project's pending requests, the ones its Inbox shows. */
export const pendingItems = (requests: readonly SecretRequest[] | undefined) => (requests ?? []).filter((item) => item.state === 'pending')

/** The Inbox row's text fields for one pending request: names and purpose, never values. */
export const rowOf = (request: SecretRequest) => ({
  key: `secret:${request.id}`,
  at: request.at,
  tag: 'key',
  title: request.purpose,
  gist: names(request),
})
