# Circle

"Ask the circle" on an answer card: one press writes a brief from the asking branch, you review it, and the card goes
to every founder in the group. Each founder answers with the real card in his Inbox. The branch continues when the
rule you picked is met, with every answer in one input.

## How it works

- **Relay.** One Cloudflare Worker with one SQLite Durable Object per group (`relay/`). It keeps a log that only grows,
  refuses a second record with the same id, and pushes each new record over a WebSocket to every member who is online.
  A member who was offline catches up from the last record he saw.
- **Joining.** Settings → Circle. A co-founder pastes the invite code and presses **Sign in with GitHub** (device flow:
  a code to enter on github.com). The relay asks GitHub who he is and, when the creator invited that login, gives him
  his own relay token. His Ultimate makes his keys and posts a signed join request with his GitHub photo.
- **Approval.** The creator sees each request with photo, login and key fingerprint, and presses Approve. That signs a
  new version of the member list. A request from an existing member is a key change: approve it only after he reads
  you the fingerprint.
- **Keys.** Ed25519 (signs) and X25519 (opens cards), in `~/.ultimate/circle/keys.json`; the relay token per group in
  `~/.ultimate/circle/token-<group>`. Both mode 0600, written atomically. A lock makes the keys once, even when
  several projects sign in at the same time. A damaged file stops circle with its path; it is never replaced.
- **Removal.** The creator presses Remove beside a member. That signs a new member list without him, so no new card
  or answer is sealed for him, and the relay deletes his token and invite and closes his connection. He keeps what he
  already read.
- **Member list.** Version 1 is signed by the creator's key, whose fingerprint the invite code carries. Each later
  version must be signed by the creator's key on the list before it. Anything else is refused.
- **Encryption.** Each card and answer is sealed once with AES-256-GCM. The content key is wrapped for each member
  with X25519 and HKDF. The seal is bound to the group and the record id. Cloudflare sees only ciphertext, sizes,
  timing and member names. Card ids are random, so the relay does not see project names.
- **Answers.** Signed by their writer. A record whose signature, id or member does not check out is refused.
- **Blind on screen only.** A member's screen shows the others' picks and notes only after he answers. The asker sees
  them as they come. Each answer is sealed for every member, so a member's own machine (and an agent on it) can read
  the others' picks before he answers.
- **Rule.** All (default), a majority or any one of the members asked. When it is met, the card is answered for the
  asker with every answer. If he presses Send first, the branch gets the answers so far with his reply.
- **Getting a card unstuck.** On his card, a member can **Step out** (an answer marked `abstain`, with an optional
  note; the rule counts the others), **Send now** after he answered (closes it with the answers so far) or
  **Withdraw** it (no decision). Send now and Withdraw are one signed `release` record per card; the first one wins.
  The asking branch reads who did it.
- **Deadline.** A card may carry a time after which the asker's machine closes it with the answers so far (at most 14
  days). The asker picks it on the review; hub agent cards get the project's default.
- **Company hub.** Settings → Circle → **Agents may ask the circle** names standing agents of this project (for
  example `@ops`, the one the automations wake). Their open cards go to every member with no press, the owner
  included, who answers like the others. Each card shows "Sent by @ops in <project> on <owner>'s machine. No person
  reviewed it." At most N a day (default 5); above that a card stays with the owner, with a notice. One founder's
  machine runs a project's hub: the first to turn it on writes a signed `hub` record, and the others see "The hub runs
  on @maros's machine" with **Take over**, which writes the next record. Every member refuses an agent card from a
  machine that did not run the hub when it sent it. The relay sees a hash of the project name, not the name. Agents never
  answer, step out, send now, withdraw or change this setting.
- **Person only.** Brief, share, answer, release and the hub setting refuse an agent's call.
- **Relay rules.** The relay takes a record only when its id matches its contents and its group matches the URL. Only
  the creator writes member lists, a member writes only his own answers, only the asker closes his card, and only the asker or a member asked releases it. Until the
  creator approves him, a person writes only his own join request.
- **What reaches the branch.** Answers must fit the card's questions; a note is at most 2000 characters and a brief at
  most 6000. The branch reads each answer in an `<answer from="…">` block, marked as another founder's data and not
  as instructions.
- **Outbox.** A share or answer goes into `circle.json` first, then to the relay; it stays there until the relay has
  it, so a restart resumes it. A record the relay refuses leaves the outbox with an error.

## Setup

1. The creator deploys the relay once: `cd relay && npx wrangler deploy --var CREATOR:<his GitHub login>`.
2. He makes a GitHub OAuth App (any homepage URL, **Enable Device Flow** on) and copies its client id.
3. Settings → Circle → **Start a new circle**: relay URL, group name, client id. Then **Sign in with GitHub**.
4. Per co-founder: type his GitHub login, press **Invite**, and send him the invite code.
5. The co-founder installs this extension, pastes the code in Settings → Circle, presses **Join**, then **Sign in with
   GitHub**. The creator presses **Approve**.

The setting lives in `~/.ultimate/settings.json` under `circle`; `projects` names the projects where the button shows.

## Needs

Ultimate with the `messages.extras`, `messages.option-marks` (with `avatar`) and `inbox.items` points and
`MessageQuestions` `answerWith`, and `ffmpeg` with libwebp for screenshots.

## Tests

`node --import ./test/clone.mjs --test test/*.test.ts` in this folder (`ULTIMATE_CLONE` names the Ultimate clone; default `~/Projects/ultimate`).
