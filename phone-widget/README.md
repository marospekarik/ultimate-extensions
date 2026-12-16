Phone widget: `summary` (what waits on the user in every running project, busy branches, last landing, Plans) and the
Omalauncher widget `60-ultimate.owl`. Copy that file to `~/.config/omalauncher/widgets/` on the phone. The widget posts
`summary` with an `Origin` header, since actions refuse requests without one, and has a **talk** chip that opens the hub with Talk on (`ultimate://open?u=…:4760/?talk=1`), and sends notes to
`/api/conversations/<id>/submit`, so a note carries the user's Tailscale login.

`jot {text, images?}` appends `- HH:MM text` to today's file in the hub's `jots/`. Each of `images`
(`{name, mimeType, data}`, base64, png, jpeg, gif or webp, at most 10 MB) is saved as `jots/YYYY-MM-DD/HHMMSS-<n>.<ext>`
and linked as `![](YYYY-MM-DD/<file>)` on the same line, so Docs shows it inline. The Android app's share chooser calls it
for "Note".

## Example

Post a note from the phone widget or the Android share sheet:

```js
await tools.action({ extension: 'phone-widget', action: 'jot', args: { text: 'Buy lentils' } })
```

This appends `- 09:30 Buy lentils` to today's jots file. The widget lives on the phone launcher, so there is no page to photograph.
