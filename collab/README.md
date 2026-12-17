# Collab

"Ask vavo too" on an answer card: one press shares the card, your picks, your note and its screenshots with your
partner. He answers it with the same card in his Inbox. His signed answer shows under your card, and your Send carries
both answers to the branch in one input.

## How it works

- **Channel.** A private git repository both people push to (`collab.repo`). Each share, answer and close is one
  SSH-signed commit that adds only files of that card. A clone lives in `~/.ultimate/collab/`.
- **Identity.** A record counts only when its commit is signed by the key on its writer's line in the channel's
  `founders` file, and that key is a Signing Key of the writer's GitHub account. Unsigned, forged and edited records
  are shown as refused and never reach a branch.
- **Privacy.** The extension pushes only to a private GitHub repository or a local path. It asks GitHub before every
  push; a public or unknown repository is refused. Calls to GitHub use the `gh` login's token (`gh auth token`). A
  tick keeps the visibility and each founder's signing keys for an hour, and keeps the last good answer when a call
  fails. Only the projects in `collab.projects` tick. Nothing is written into the project's own repository.
- **Screenshots.** Each one is re-encoded as WebP, at most 1600 px and 400 KB (`ffmpeg` with libwebp). A larger one is
  left out, and the card says so.
- **The asker's card.** It stays open. A line shows what was sent; **Update for vavo** sends a new revision after you
  change your picks. When vavo answers, a line shows his answer. You press Send as always; the branch gets your answer
  plus a note with his answer and either "Agree" or the questions you differ on, with an instruction to ask again
  about the difference.
- **The partner's Inbox.** A `joint` row per open card, in the project it came from (or the first listed project).
  The pane shows the text, screenshots, the asker's picks and note, and the real answer card. After 24 h without his
  answer, the row says "Waiting 1 day". There is no timeout: the asker may send alone, and the row closes.
- **Offline.** A write that cannot reach the channel is saved and sent on the next tick (every 2 minutes).

## Setting

In `~/.ultimate/settings.json`:

```json
{
  "collab": {
    "me": "maros",
    "partner": "vavo",
    "repo": "git@github.com:<org>/<private-repo>.git",
    "signingKey": "~/.ssh/id_ed25519",
    "projects": ["forma.cam", "lora-pilot", "latent-works"],
    "logins": { "maros": "<github login>", "vavo": "<github login>" }
  }
}
```

`projects` are folder names of the projects where the button shows. The first one also shows cards from projects the
partner does not run.

## Needs

- Ultimate with the `messages.extras` and `inbox.items` points and `MessageQuestions` `answerWith` (all in HazAT/ultimate
  since 2026-12-09, commit 4095e3b), and an answer card that keeps the drafts of extension cards (negative ids).
- `git` 2.34 or later (SSH signing), `ssh-keygen`, `ffmpeg` with libwebp.

## Tests

`node --test test/*.test.ts` in this folder.
