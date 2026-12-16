# Ultimate extensions

Personal extensions for [Ultimate](https://github.com/HazAT/ultimate), each installable on its own. They are user
extensions built on Ultimate's public extension API (facets, documents, actions, services and the `@/sdk`); none
changes Ultimate itself.

## What you get

Every picture is a demo project with made-up data.

<table>
<tr>
<td width="33%" valign="top"><a href="project-rail"><img src="project-rail/screenshot.webp" alt="Project rail"></a><br><b><a href="project-rail">Project rail</a></b><br>One tile per running project; click to switch.</td>
<td width="33%" valign="top"><a href="subscriptions"><img src="subscriptions/screenshot.webp" alt="Subscriptions"></a><br><b><a href="subscriptions">Subscriptions</a></b><br>Claude, Ollama, Antigravity and OpenAI usage at a glance.</td>
<td width="33%" valign="top"><a href="pull-requests"><img src="pull-requests/screenshot.webp" alt="Pull requests"></a><br><b><a href="pull-requests">Pull requests</a></b><br>Review and merge GitHub PRs without leaving Ultimate.</td>
</tr>
<tr>
<td width="33%" valign="top"><a href="pr-fit"><img src="pr-fit/screenshot.webp" alt="PR fit"></a><br><b><a href="pr-fit">PR fit</a></b><br>A dot on each PR: worth adopting, worth watching, or skip.</td>
<td width="33%" valign="top"><a href="docs"><img src="docs/screenshot.webp" alt="Docs"></a><br><b><a href="docs">Docs</a></b><br>Your repo's Markdown and reports, with editing and comments.</td>
<td width="33%" valign="top"><a href="atlas"><img src="atlas/screenshot.webp" alt="Atlas"></a><br><b><a href="atlas">Atlas</a></b><br>A code map of boxes you open in place, with quick answers.</td>
</tr>
<tr>
<td width="33%" valign="top"><a href="sync"><img src="sync/screenshot.webp" alt="Sync"></a><br><b><a href="sync">Sync</a></b><br>Git status against upstream; pull, push or open a PR.</td>
<td width="33%" valign="top"><a href="runpod"><img src="runpod/screenshot.webp" alt="Runpod"></a><br><b><a href="runpod">Runpod</a></b><br>Running pods with cost per hour, and Stop or Terminate.</td>
<td width="33%" valign="top"><a href="secret-request"><img src="secret-request/screenshot.webp" alt="Secret request"></a><br><b><a href="secret-request">Secret request</a></b><br>A masked card so a key never goes into chat.</td>
</tr>
<tr>
<td width="33%" valign="top"><a href="waiting-on-you"><img src="waiting-on-you/screenshot.webp" alt="Waiting on you"></a><br><b><a href="waiting-on-you">Waiting on you</a></b><br>MCP servers that need a key show up in the Inbox.</td>
<td width="33%" valign="top"><a href="ephemeral"><img src="ephemeral/screenshot.webp" alt="Ephemeral"></a><br><b><a href="ephemeral">Ephemeral</a></b><br>A throwaway agent runs one task in a sandbox.</td>
<td width="33%" valign="top"><a href="talk"><img src="talk/screenshot.webp" alt="Talk"></a><br><b><a href="talk">Talk</a></b><br>Speak to @ultimate in real time from the composer.</td>
</tr>
<tr>
<td width="33%" valign="top"><a href="acp"><img src="acp/screenshot.webp" alt="ACP"></a><br><b><a href="acp">ACP</a></b><br>Chat with Antigravity through its Agent Client Protocol.</td>
<td width="33%" valign="top"><a href="swipe-drawers"><img src="swipe-drawers/screenshot.webp" alt="Swipe drawers" height="260"></a><br><b><a href="swipe-drawers">Swipe drawers</a></b><br>Swipe to open the sidebar and panels on a phone.</td>
<td width="33%"></td>
</tr>
</table>

### No picture

These have no page to show. Each README has a short usage example.

- [antigravity](antigravity): lets an agent hand a task to Antigravity.
- [agent-usage](agent-usage): a small run count beside each agent in the Agents panel.
- [cf-fetch](cf-fetch): a page reader that gets past bot checks.
- [last30days](last30days): research across Reddit, Hacker News and GitHub.
- [native-bridge](native-bridge): connects the Android app's WebView to push and share.
- [openai-images](openai-images): OpenAI image generation for `models.generateImages`.
- [phone-widget](phone-widget): a launcher widget and a `jot` action for notes.
- [restart-projects](restart-projects): restarts every other running project.
- [theme-sync](theme-sync): one light or dark theme for every project.

Each extension's README lists what it needs and its settings. `pull-requests` needs the `gh` CLI logged in;
`subscriptions` reads usage through the providers' own logins and keys, which never leave the machine.

## Listed in Ultimate Extensions

Every extension folder has an `ultimate.json` manifest, so the extensions can appear in the Ultimate Extensions
catalogue. When the catalogue is live, you install an extension from it in Ultimate. You do not need to clone this
repository.

To publish a release, push a tag named `<id>/vX.Y.Z`. For example, `pull-requests/v1.0.1`. The tag version must match
`version` in that folder's `ultimate.json`. The workflow in `.github/workflows/release.yml` then builds
`<id>-<version>.tar.gz` and creates a GitHub release with it.

## Install

```shell
git clone https://github.com/marospekarik/ultimate-extensions ~/ultimate-extensions
mkdir -p ~/.ultimate/extensions
ln -s ~/ultimate-extensions/<name> ~/.ultimate/extensions/<name>
```

Ultimate loads a new user extension within seconds, in every project; no restart. Uninstall with
`rm ~/.ultimate/extensions/<name>` (it removes the link, not the clone).

## Update

```shell
git -C ~/ultimate-extensions pull
```

No restart: Ultimate reloads an extension when its files change.

## Project sync

The `docs` and `pull-requests` copies in forma.cam, latent-works and lora-pilot follow this repo: install `sync-project-extensions.hook` as `post-commit` and `post-merge` (see its first lines), and each change to those two folders asks the projects to update their copy.

## Licence

[Apache 2.0](LICENSE). Provided as is, without warranty.
