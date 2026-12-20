const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The local address of a PR run: the localhost URL on the log line that is `prefix` followed by that URL, or by a public
 * URL and `  (local: <url>)`. Display only: never proxy or publish a service from PR output.
 */
export function localAddress(log: string, prefix: string) {
  const match = new RegExp(
    `^${escape(prefix)}(?:https?://\\S+  \\(local: )?(http://(?:localhost|127\\.0\\.0\\.1):([1-9]\\d{0,4}))\\)?$`,
    'm',
  ).exec(log)
  return match && Number(match[2]) <= 65535 ? match[1] : undefined
}
