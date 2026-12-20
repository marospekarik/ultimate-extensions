# Compact chip

Shows @ultimate's compaction nudge outside the chat, so it doesn't get lost in a long transcript.

- **Sidebar:** while the built-in `compaction-nudge` automation has a prompt for @ultimate, a line `Context 41% · compact` shows under @ultimate's row, below the Inbox line. A click opens the nudge itself: the same title, text and buttons as the bar above the composer.
- **Phone:** the same chip shows on the status line at the top (below 1024 px). A tap opens the same menu with 44 px buttons.

The chip reads the nudge's prompt document (`automations.prompts`), so it uses the automation's threshold and never a second number. A press runs the bar's own code: it sends the text as you and dismisses the prompt, so the chip and the bar go away together. The percent is @ultimate's live context fill.

It imports `PromptBar`, `PromptsDoc`, `ContextDoc` and `StandingDoc` from Ultimate's built-in extensions. If upstream renames one of them, the chip shows an error card in its place; update the import.

Turn it off with `{ "extensions": { "disable": ["compact-chip"] } }`.
