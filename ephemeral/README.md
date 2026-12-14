![An ephemeral run card with its task and answer](screenshot.webp)

Runs a throwaway agent on one task in a fresh sandbox. The sandbox is deleted when the agent answers, and the agent
knows nothing of earlier, later or parallel runs.

## What it adds

- **`ephemeral {task, inputs?, model?}`**: copies `inputs` (files or folders, resolved against the caller's cwd) into a
  new run folder and starts the `ephemeral` agent on `task`. It returns at once; a card in the caller's transcript
  shows the run (model, elapsed time, `open #child`, `stop`), and the result arrives as an input that wakes the caller.
- **The `ephemeral` agent** (`agents/ephemeral.md`, family `tiny`): no memory, no project context, no skills, no
  summaries. Its system prompt is its own instructions only; every other extension is excluded from the child.
  Tools: `sandbox_bash`, `web_search`, `web_fetch`.
- **`sandbox_bash`**: bash inside bubblewrap. The only paths are `/usr` (read-only), `/in` (the inputs, read-only),
  `/out` and `/work` (writable). No network, no `/home`, no `/etc/passwd`, a cleared environment, and a user scope
  capped at 512 tasks and 4 GB memory.
- **The result**: the agent's answer goes to the project's reports folder (`YYYY-MM-DD-<slug>.md`) with the regular
  files from `/out` copied into a folder next to it. Symlinks in `/out` are dropped. The run folder is deleted.

## Needs

- `bwrap` (`/usr/bin/bwrap`, Ubuntu's `bubblewrap` package) and `systemd-run --user`.
- An agent that should call it lists `ephemeral` in its tools, or in an overlay's `addTools`.
