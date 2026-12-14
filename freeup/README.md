Free up RAM from the status line (or ⌘K → "Free up resources"; on a phone the chip is in the ⋯ menu). It lists only things that are safe to stop and can start again, each with its RAM and the command that starts it again. Tick items, press "Stop selected", and the panel shows the available RAM (`MemAvailable`) before and after.

Candidates: idle Docker containers, side services (mockups, browsers, hermes-dashboard and others), other projects' `ultimate@` units, the BB app, Hermes tool runs over 6 h and headless Chromium over 2 h. Never listed: the hub, the host's own unit, landers (`/lander/` paths, `ULTIMATE_RUN_GROUP`), Honcho API and database, ntfy, Proton Bridge, Radicale. A project whose lander is running shows a warning.

The browser sends ids only. The server builds the list again, refuses an id that is not on it or is on the never-list, and runs fixed argument lists, never a string from the page.

A stopped `ultimate@` unit stays stopped after a landing: `restart-projects` (run by the "A1 Core landing" automation) restarts only projects that are running, and systemd's `Restart=on-failure` ignores a manual stop.

Rules ported from `~/.ultimate/bin/freeup`; unlike it, Docker memory (KiB, MiB, GiB) is read correctly. Personal extension: `~/.ultimate/extensions/freeup/`.
