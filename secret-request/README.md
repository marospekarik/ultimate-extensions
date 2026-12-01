Lets an agent ask you for an external service's key (an API key, a token) without you pasting it into chat and
without it going into Ultimate Secrets. Modelled on BB's built-in Secrets plugin (`bb secret request`).

## What it adds

- **`request_secret {names, purpose, path, describe?}`**: shows a card in the transcript with the purpose, the target
  file and one masked field per name. It returns at once; the agent is not blocked.
- **Save** merges the values into the dotenv file `path` (mode 0600, written atomically). Other lines, comments,
  `export` prefixes and line endings are kept. A file that assigns a requested name twice, or holds a multi-line quoted
  value, is refused. **Cancel** writes nothing.
- **Inbox, across projects:** every pending request of every running project on this machine is an Inbox item in
  whichever project's UI is open. This project's own come live from its document as `secret:<id>`; the others' come
  from the `all` action as `secret:<project>:<id>`, read every 15 s and on focus. Each row's gist starts with the
  project, and its pane is the masked form with the project and the target file. The item leaves everywhere once the
  request is saved or cancelled. The point is declared by its id (`inbox.items`), since a user extension can't import
  the Inbox's `ui.solid.tsx`.
- **Cross-project route:** `all` asks each running project's instance for its `pending` requests over loopback, the
  same route codemode's cross-project reads use (`lib/remote.ts`: `POST <url>/api/extensions/…/actions/…` with the
  target's own `Origin`); a project that doesn't answer within 3 s is left out. `submit` and `cancel` with a `project`
  forward the call to that project's instance, which writes the file and wakes the asking conversation there, as if it
  was saved in its own UI. Only names, purposes and paths cross, plus the values of a submit, which go straight
  through to the owning instance and are never stored.
- **Push:** a new request sends one notification, from the instance that owns it (other instances only read), through the optional `push` extension (`host.want`), titled
  `Key needed: <names>` with the purpose as its body; tapping it opens `/?inbox=secret:<id>`. Saving or cancelling
  closes it on every device. Only names and the purpose go out, never values.
- **The result** arrives in the calling conversation as an input: the path, the names and how many were added, updated
  or unchanged. It never carries values.

## Where values go, and where they never go

- Values go only from the browser to the `submit` action and then into the file. They are not stored in the
  `secret-request.requests` document (names and state only), nor in the transcript, the tool result or errors. The call
  trace redacts the action's `secrets` argument by its key name.
- `submit` and `cancel` are `userActions`, so agents cannot call them, and Save carries `data-agent-confirm`, so the
  browser tool cannot press it.
- `path` must be inside the home folder. A symlink to outside it is refused, and so is `~/.ultimate/secrets.json`.

## Limits

- **The file is not a vault.** It is a plain file only you can read; an agent's shell could still print it. Only the
  tool's instructions tell agents to load it (`set -a; . <path>; set +a; <command>`) and never print it. Ultimate
  Secrets works the same way.
- **MCP servers** substitute `${NAME}` only from Ultimate Secrets. To use a key from one of these files, wrap the
  server's command: `sh -c 'set -a; . ~/.config/my-app/.env; exec my-server'`.
- Keys Ultimate itself reads (an extension's declared secret, an MCP `${NAME}`) still belong in ⌘K → Secrets.
