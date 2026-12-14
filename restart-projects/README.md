Restarts every other running Ultimate project on this machine, in parallel, and reports one row per project to the root conversation when all finish.

`restart-projects/restart` takes no arguments. For each project in `host.projects()` order it skips the host itself, projects that are not running and supervisors that do not run this clone's `bin/ultimate.ts` (skipped projects get no row). It restarts in place (`POST /api/restart`, then waits for the new generation on the event stream). It falls back to `systemctl --user restart <unit>` when the in-place restart is refused, fails or takes over 90 s, or when the unit started before `bin/` or its unit file changed (or needs a daemon-reload). A failure of one project never stops the others. The run is a durable task: a crash mid-run reruns it, which restarts projects again, harmlessly.

Rows: `[{{ name, unit, status: 'ok' | 'fallback' | 'failed', before, after, reason?, error? }] }`, with `before` and `after` the served generations, `reason` the cause of a fallback and `seconds` how long an in-place restart took. A fallback `reason` names the wait and the supervisor's last "did not release" journal line when there is one, e.g. `in-place timed out after 90 s: core 2 did not release (open connections)`. The card keeps one line per project and shows `seconds` on rows that succeeded in place.

`restart` returns `{ started: true }` at once; the restarts run as a durable task and the rows arrive as one `restart-projects.result` input in the root conversation (a card listing each project). The systemctl fallback restarts only units named by `systemctl --user list-units 'ultimate@*'`, never a glob.

Personal extension: lives in `~/.ultimate/extensions/restart-projects/`, loads in every project.

## Example

Run it once after you land a core change, from any conversation:

```js
await tools.action({ extension: 'restart-projects', action: 'restart' })
```

Later one result card lists each project as `ok`, `fallback` or `failed`. It restarts real projects, so there is no demo picture.
