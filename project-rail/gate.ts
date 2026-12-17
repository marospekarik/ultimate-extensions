/** Throws unless a person pressed the button: an agent's or the app's call never stops or starts a server. */
export function personOnly(ctx: { by: { source: string } }) {
  if (ctx.by.source !== 'person')
    throw new Error('Only the user stops or starts a project server: ask them to use the rail menu')
}
