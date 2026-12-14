/**
 * OpenAI API spend, from the Costs API (https://platform.openai.com/docs/api-reference/usage/costs):
 * `GET /v1/organization/costs` with an Admin key answers daily buckets (`start_time`, `results[].amount.value` in
 * dollars) and a `next_page` cursor while `has_more`. The reading holds this UTC month's total and today's.
 */
import { retryAfter } from './anthropic.ts'

export type Snapshot = { at: number; month: number; today: number }

export type Result =
  | { ok: true; snapshot: Snapshot }
  | { ok: false; problem: string; limited?: boolean; retryAfter?: number }

type Bucket = { start_time?: number; results?: { amount?: { value?: number } }[] }
type Page = { data?: Bucket[]; has_more?: boolean; next_page?: string }

/** Sums the daily buckets: the month's total and the day starting at `dayStart` (seconds). */
export function totals(buckets: Bucket[], dayStart: number): { month: number; today: number } {
  let month = 0
  let today = 0
  for (const bucket of buckets) {
    const sum = (bucket.results ?? []).reduce((all, result) => all + (result.amount?.value ?? 0), 0)
    month += sum
    if ((bucket.start_time ?? 0) >= dayStart) today += sum
  }
  return { month, today }
}

export async function fetchOpenai(key: string, now = Date.now(), fetcher: typeof fetch = fetch): Promise<Result> {
  const date = new Date(now)
  const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000
  const buckets: Bucket[] = []
  let page: string | undefined
  try {
    do {
      const url = new URL('https://api.openai.com/v1/organization/costs')
      url.search = new URLSearchParams({
        start_time: String(monthStart),
        bucket_width: '1d',
        limit: '31',
        ...(page ? { page } : {}),
      }).toString()
      const response = await fetcher(url, {
        headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      })
      if (response.status === 401 || response.status === 403)
        return { ok: false, problem: 'key rejected — paste an Admin key with read access to costs' }
      if (response.status === 429) {
        const wait = retryAfter(response.headers.get('retry-after'), now)
        return { ok: false, problem: 'rate limited by openai.com', limited: true, ...(wait === undefined ? {} : { retryAfter: wait }) }
      }
      if (!response.ok) return { ok: false, problem: `openai.com answered ${response.status}` }
      const body = (await response.json()) as Page
      buckets.push(...(body.data ?? []))
      page = body.has_more ? body.next_page : undefined
    } while (page)
  } catch {
    return { ok: false, problem: 'openai.com unreachable' }
  }
  return { ok: true, snapshot: { at: now, ...totals(buckets, dayStart) } }
}
