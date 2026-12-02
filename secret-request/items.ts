import type { SecretRequest } from './types.ts'

/** One project's pending requests, as the `all` action returns them. */
export type ProjectRequests = { project: string; current: boolean; requests: SecretRequest[] }
export type Pending = { key: string; project: string; remote: boolean; request: SecretRequest }

export const names = (item: SecretRequest) => item.fields.map((field) => field.name).join(', ')

/**
 * Every pending request as an Inbox entry: this project's from its own document as `secret:<id>`, the other projects'
 * from the `all` read as `secret:<project>:<id>`. This project's own row in `all` is skipped, since the document is live.
 */
export function pendingItems(own: readonly SecretRequest[] | undefined, all: readonly ProjectRequests[] | undefined): Pending[] {
  const here = all?.find((each) => each.current)?.project ?? 'this project'
  return [
    ...(own ?? [])
      .filter((item) => item.state === 'pending')
      .map((request) => ({ key: `secret:${request.id}`, project: here, remote: false, request })),
    ...(all ?? [])
      .filter((each) => !each.current)
      .flatMap((each) =>
        each.requests.map((request) => ({ key: `secret:${each.project}:${request.id}`, project: each.project, remote: true, request })),
      ),
  ]
}

/** The Inbox row's text fields for one pending request: names, purpose and project, never values. */
export const rowOf = (entry: Pending) => ({
  key: entry.key,
  at: entry.request.at,
  tag: 'key',
  title: entry.request.purpose,
  gist: `${entry.project} · ${names(entry.request)}`,
})
