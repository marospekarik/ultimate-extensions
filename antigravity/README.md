Lets Ultimate's agents delegate a task to Antigravity through `agy acp` and get the result as an input.

Install the Antigravity CLI and run `agy` once interactively to log in. This extension needs the `acp` extension (it uses its service). Enable `acp` and `antigravity` in the Extensions tab. An agent gets the deferred `antigravity` tool when its definition names it: `addTools: [antigravity]` in an overlay or `antigravity` in its `tools` list.

## The `antigravity` tool

`antigravity { task, model?, conversation?, wait? }` opens an ACP conversation owned by the caller in the caller's working directory and sends the task, so it nests under the caller in the sidebar like a subagent while it runs. Pass the Ultimate ACP conversation id as `conversation` to send another task to the same conversation. Only the agent that started it can continue it with this tool.

`model` takes an `agy models` id, such as `gemini-4-neon-high`. The id also sets the effort (`-low` to `-xhigh`). Without it, agy uses its default model. The model is set with ACP `session/set_model` and applies again when the session reloads. An unknown id fails the run with an error that names `agy models`. A follow-up with `conversation` keeps the model the conversation started with; passing `model` with `conversation` is refused.

[Google's Antigravity terms](https://antigravity.google/terms), §6 (rewritten around November 30, 2026), say that “running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, …, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, …)—is permitted”. Antigravity owns its login, model and history. Ultimate sends no system prompt or transcript history and offers the caller's eligible tools over [MCP](../acp/README.md). Delegated sessions run with `--dangerously-skip-permissions`, so use a worktree if Antigravity should change files.

The caller gets one `antigravity.result` input with Antigravity's answer, the stop reason (`SUCCESS` for `end_turn`), the Ultimate ACP conversation id, and token usage if Antigravity reports it. The card links to the transcript. Concluded callers get nothing. By default the tool returns at once; with `wait: true` it waits for the outcome or a steer.

A restart interrupts a running turn and never repeats its prompt, since it may have already changed files. The `interrupted` result includes the ACP conversation id if the session started.

## Telemetry

Antigravity's "Enable Telemetry" is saved with the Google account, not in agy's `settings.json`, so Ultimate cannot read or set it. While it is on, Google may use the tasks and the code agy reads for training (terms §3, §5). Turn it off in agy's `/config`.

## Sharing

Only one person's entitlement may be used. `acp` refuses browser actions from any Tailscale login other than the machine owner's. This tool runs for whoever is behind the agent that calls it, so don't enable it on an instance others drive.

`ULTIMATE_AGY_COMMAND` overrides the executable (defaults to `agy`). `test/model.test.ts` runs a fake agy (`test/fake-agy.mjs`). Run it from an Ultimate clone with this folder linked as `.ultimate/extensions/antigravity` and `acp` beside it: `node_modules/.bin/vitest run --project node .ultimate/extensions/antigravity/test/`.

## Example

Name the tool in an agent's definition (`addTools: [antigravity]`), then ask the agent to delegate:

```js
antigravity({ task: 'Review src/recipes.ts and list any bug you find.', wait: true })
antigravity({ task: 'Assess this design.', model: 'gemini-4-neon-high', wait: true })
```

The run shows as a small result card in the caller's transcript (status, time, tokens). It needs a logged-in `agy`, so there is no demo picture.
