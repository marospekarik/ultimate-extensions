The **Atlas** app: the project's code map, from [Atlas](https://github.com/papapitufo/atlas) (MIT), with quick answers about any box.

## Use

- Open the **Atlas** tab, or ⌘K **Open the code map**. The map is the project's `.atlas/atlas.html`. Double-click a box to open it in place.
- Right-click a box, or long-press it on a phone. Choose **Explain this**, **How does it connect?**, **What's risky here?** or **Ask a question…**. The answer shows in a panel next to the box (a bottom sheet on a phone). Follow-up questions keep the earlier answers.
- **Continue in chat** puts a prompt about the box into the docked conversation's composer. You send it yourself.
- **Rebuild** in the header runs the builder on `.atlas/model.json`. The header shows the map's age and the number of commits since it was built.
- Without a map, **Map this project** asks @ultimate to run the `atlas` skill.

## How it works

- The viewer is the pinned `viewer.html` of the `atlas` skill (`~/.ultimate/skills/atlas`, a link into `~/.ultimate/vendor/atlas`; read its `PINNED.md`). `page.ts` serves it in an `<iframe srcdoc sandbox="allow-scripts allow-forms">`, with no `allow-same-origin`. Its CSP is `default-src 'none'` and `form-action 'none'`, so it loads nothing from the network: elkjs comes inline from the skill's `vendor/elk.bundled.js`, and the Google Fonts are dropped.
- `shim.ts` runs before the viewer and answers it over `postMessage`. The page accepts messages only from that frame.
  - `window.claude.use("sample")` → the `ask` action.
  - `fetch("source.json" | "diffs.json")` → the `file` action.
  - `localStorage` (box positions, theme) → the UI state key `ext.atlas.store`.
  - the clipboard → the composer.
- `ask` sends the viewer's prompt (the map around the box and up to 60,000 characters of its code) to the `fast` model family. A preview uses its `ULTIMATE_MODEL`. Each answer is one model call, with no tools.

## Actions

| Action | Args | Result |
| --- | --- | --- |
| `map` | none | `{ status: 'none', model }` or `{ status: 'ok', name, builtAt, newCommits?, page }` |
| `file` | `{ name: 'source' \| 'diffs' }` | the JSON file, or null |
| `ask` | `{ messages }` (a string, or `[{ role, content }]` ending with the user's turn) | `{ text }` |
| `rebuild` | none (user only) | `{ summary }` |

## Re-pinning Atlas

`page.ts` and `shim.ts` depend on these viewer internals: the `/*__DATA__*/null` and `/*__TITLE__*/` markers, the jsdelivr elkjs `<script>`, `"elk.aspectRatio": "1.7"`, `window.claude.use`, the `fetch` of `source.json` and `diffs.json`, `localStorage`, `navigator.clipboard`, and the ids `#menu`, `#ask`, `#ui`, `#tl`, `#cap`, `#diff`, `#hint` and `#stage`. A missing marker fails with an error that names `page.ts`. Check the rest on a preview after every re-pin.

## Tests

`node --test test/*.test.ts` in this folder.
