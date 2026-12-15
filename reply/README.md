Reply: answer one exact message, messenger style.

- **Reply** (arrow in a message's action row, always visible on touch) shows a card above the input ("Replying to <author>", excerpt). The draft stays clean. Tap the card to jump to the message. × cancels the reply.
- **Sent**, the message starts with `> Replying to #<conversation>/<entry> (<author>): <excerpt>`, so the agent can read the exact message by its mention. The transcript shows that line as a compact quote card above the bubble.
- Needs the core `ComposerPrefix` point (fork patch). The open reply is per-conversation UI state, so it survives reload. Replying to another message swaps it.
