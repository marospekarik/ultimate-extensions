/** Pure helpers: build the Atlas frame's page and check what the frame may ask. No imports, so tests run them alone. */

const FONTS = /<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*/g
const ELK = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/elkjs@[^"]+\/elk\.bundled\.js"><\/script>/
const ASPECT = '"elk.aspectRatio": "1.7"'
const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'"

/** The `DATA` JSON a build wrote into `atlas.html`; the builder escapes `<`, so it never holds `</script>`. */
export function mapData(atlasHtml: string) {
  const start = atlasHtml.indexOf('const DATA=')
  const end = atlasHtml.indexOf('</script>', start)
  if (start < 0 || end < 0) throw new Error('.atlas/atlas.html has no map data: rebuild it with the atlas skill')
  return atlasHtml.slice(start + 'const DATA='.length, end)
}

const swap = (text: string, from: string | RegExp, to: string, what: string) => {
  if (!(typeof from === 'string' ? text.includes(from) : from.test(text)))
    throw new Error(`The pinned Atlas viewer has no ${what}: review the re-pin against atlas/page.ts`)
  return text.replace(from, () => to)
}

/**
 * The viewer page with the project's map, served to a sandboxed frame: the CDN script becomes the local elkjs, the
 * fonts go, a CSP stops every network load, and the shim (`frame-shim.js`) answers what the viewer asks the page.
 */
export function framePage(parts: {
  viewer: string
  data: string
  title: string
  elk: string
  shim: string
  css: string
}) {
  if (parts.elk.includes('</script')) throw new Error('elk.bundled.js holds </script>: it cannot be inlined')
  let page = parts.viewer.replace(FONTS, '')
  page = swap(page, '<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`, '<head>')
  page = swap(page, '/*__TITLE__*/', parts.title.replace(/[<&]/g, ''), 'title marker')
  page = swap(page, '/*__DATA__*/null', parts.data, 'data marker')
  page = swap(page, ELK, `<script>${parts.elk}</script>\n<style>${parts.css}</style>\n<script>${parts.shim}</script>`, 'elkjs script')
  page = swap(page, ASPECT, `"elk.aspectRatio": innerWidth < 640 ? "0.6" : "1.7"`, 'layout aspect ratio')
  return page
}

type Message = { role: 'user' | 'assistant'; content: string }

const LIMIT = 400_000

/** The viewer's `sample` messages (a string, or turns ending with the user's) as one model input. */
export function askInput(messages: unknown) {
  const turns: Message[] =
    typeof messages === 'string'
      ? [{ role: 'user', content: messages }]
      : Array.isArray(messages) &&
          messages.every(
            (m) =>
              m && typeof m === 'object' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
          )
        ? (messages as Message[])
        : []
  if (!turns.length || turns.at(-1)!.role !== 'user')
    throw new Error('Expected { messages: string | [{ role, content }] } ending with a user turn')
  const input = turns
    .map((m, i) =>
      m.role === 'assistant'
        ? `YOUR EARLIER ANSWER\n${m.content}`
        : i === 0
          ? m.content
          : `FOLLOW-UP QUESTION\n${m.content}`,
    )
    .join('\n\n')
  if (input.length > LIMIT) throw new Error(`The question is ${input.length} characters; at most ${LIMIT}`)
  return input
}
