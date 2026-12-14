const head = /^> Replying to #(\d+)\/(\d+) \(([^)\n]*)\): ([^\n]*)\n\n/

export type Quote = { conversation: number; entry: number; author: string; excerpt: string; rest: string }

export function quoted(text: string): Quote | undefined {
  const match = head.exec(text)
  if (!match) return undefined
  return {
    conversation: Number(match[1]),
    entry: Number(match[2]),
    author: match[3]!,
    excerpt: match[4]!,
    rest: text.slice(match[0].length),
  }
}

export function plain(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function withQuote(text: string, quote: { conversation: number; entry: number; author: string; text: string }) {
  const excerpt = plain(quote.text).slice(0, 140)
  return `> Replying to #${quote.conversation}/${quote.entry} (${quote.author}): ${excerpt}\n\n${quoted(text)?.rest ?? text}`
}
