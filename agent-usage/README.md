A small muted number at the end of each agent row in the Agents panel: how many times this project ran that agent. The least-used agents read quieter (lower opacity, a faint `0` for one never run); hover a number for the exact count and the last-used date.

One run is one conversation that ran as the agent: a `subagent start` child, an automation run or a standing agent configured from that definition (its `ultimate.agent-profile` document), or a branch, which runs as `coordinator`. Agents made on the fly have no definition and are not counted. Concluded conversations count. On v2, only the chapter that was active at the move counts: older chapters went to the `backups/pre-v2-*` folder.

The server's `usage` action reads each conversation's agent once and keeps it in memory; the page asks again every minute and on focus.

It provides the `subagents.mark` point, which the Agents panel renders at the end of each definition row. Upstream v2 has no such point yet, so on v2 the number shows only where a clone adds it.

Personal extension: lives in `~/.ultimate/extensions/agent-usage/`, shows in every project. Turn it off with `{ "extensions": { "disable": ["agent-usage"] } }`.

**On Ultimate v2:** upstream v2 has no `subagents.mark` point, so this count shows nowhere. At the v2 cutover, add `"agent-usage"` to `extensions.disable` in `~/.ultimate/settings.json`. Keep this folder.

## Example

In the Agents panel (Settings → Agents & model families) each definition row ends with a small number, for example `ultimate 12` or `reviewer 0`. Hover it for the count and the last-used date. It needs a build with the `subagents.mark` point, so there is no picture.
