Phone widget: `summary` (what waits on the user in every running project, busy branches, last landing, Plans) and the
Omalauncher widget `60-ultimate.owl`. Copy that file to `~/.config/omalauncher/widgets/` on the phone. The widget posts
`summary` with an `Origin` header, since actions refuse requests without one, and sends notes to
`/api/conversations/<id>/submit`, so a note carries the user's Tailscale login.

`jot {text, images?}` appends `- HH:MM text` to today's file in the hub's `jots/`. Each of `images`
(`{name, mimeType, data}`, base64, png, jpeg, gif or webp, at most 10 MB) is saved as `jots/YYYY-MM-DD/HHMMSS-<n>.<ext>`
and linked as `![](YYYY-MM-DD/<file>)` on the same line, so Docs shows it inline. The Android app's share chooser calls it
for "Note".
