Phone widget: `summary` (what waits on the user in every running project, busy branches, last landing, Plans) and the
Omalauncher widget `60-ultimate.owl`. Copy that file to `~/.config/omalauncher/widgets/` on the phone. The widget posts
`summary` with an `Origin` header, since actions refuse requests without one, and sends notes to
`/api/conversations/<id>/submit`, so a note carries the user's Tailscale login.
