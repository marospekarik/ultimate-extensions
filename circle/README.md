# Circle

"Ask the circle" on an answer card: one press writes a brief from the asking branch, you review it, and the card goes
to every founder in the group. Each founder answers with the real card in his Inbox. The branch continues when the
rule you picked is met, with every answer in one input.

## How it works

- **Relay.** One Cloudflare Worker with one SQLite Durable Object per group (`relay/`). It keeps a log that only grows,
  refuses a second record with the same id, and pushes each new record over a WebSocket to every member who is online.
  Each project keeps the log it received in `circle-log-<group>.jsonl`, so after a restart it asks only for newer
  records, in pages of 200. One socket per project, not per team: separate sockets cost under 1 % of the free plan,
  and the paged catch-up removes the real cost (a full replay on each reconnect).
- **Invite links (one screen, v0.8.1).** The invite card shows the GitHub login, the role (member or observer), the
  scope (the group and its projects), the expiry (7 days, single use) and **What they will see**, built from the team
  policy and this project's share switches only, never from a card or a title. One passkey press sends it. The link
  works once, for that login only; the relay keeps only a hash of its secret and binds it to the GitHub user id at
  first use. The owner's machine keeps the role, so his approval card offers that role first. The role in the link
  only tells the joiner what he joins: approval still needs the owner's press after the four words match. The link
  opens the relay's `/join` page, which opens the co-founder's Ultimate at Settings → Circle with the code filled in.
  He reads who invites him, as what and until when, presses **Join**, and GitHub's device sign-in starts at once.
- **Approval.** An owner sees each request with photo, login and four words from the key. He presses Approve only when
  the co-founder reads him the same four words. Approve signs that exact key into a new member list.
- **Owners.** The creator is the first owner. One owner signs member changes. A change to the owners or to an owner's
  key needs a second owner's co-sign once there are two owners: the first owner's change waits in the others'
  Settings as "Waiting for your co-sign". A lost owner key is replaced with its recovery code, so two owners never block. The relay and every client check member lists the same way, so a list one owner signed alone is refused
  everywhere and never takes its version number.
- **Device keys and the recovery code (v0.5).** At a one-time step in Settings → Circle, each member writes down a
  12-word recovery code and makes a passkey. His person key signs one `vault` record that names a recovery key (made
  by scrypt from the code) and holds his box key encrypted under the code. The recovery key certifies a device key
  per machine, with that machine's passkeys. From then on only certified device keys sign his records, and
  `keys.json` holds no person key. **Remove** beside a device revokes its key and its relay token; the other devices
  keep working. On a new machine, or after losing every device, he pastes the circle's invite code under "I am a
  member and have my recovery code", signs in with GitHub and types the code: no owner has to approve him again.
- **Passkey on person-only actions (v0.5).** Answer, share, Step out, Send now, Withdraw, approve, remove, owner
  changes, co-sign, invite, the hub setting, take over, hub keys, decisions and Write to repo each ask the passkey
  (fingerprint, PIN or phone, with user verification). The server first answers with a challenge; the browser asks
  the passkey and sends the assertion back. For a record, the challenge is the hash of the record itself, so every
  member and the relay check the assertion too. An agent on the machine, with `curl` and a forged
  `x-ultimate-source: person` header or with `keys.json`, gets only the challenge. A passkey belongs to one host name:
  each address of Ultimate (localhost, the tailnet name) gets its own passkey with the recovery code. Passkeys need a
  host name, not an IP address.
- **Decisions (v0.5).** Settings → Decisions lists every card that was decided or sent: the question, the decider and
  his reason (his note), the advisers' answers, an owner, an optional due date and a status (open, done, reversed),
  searchable. A follow-up is a sealed `decision` record; only the next version from a member who was asked counts.
  **Write to repo** starts a conversation with its own worktree that commits `decisions/YYYY-MM-DD-<slug>.md` and
  submits it to the project's lander, which merges or opens a pull request as the project's settings say. **Import**
  reads a folder of decision pages (default `wiki/decisions`) and logs each page that still waits on a founder.
- **Team status and brief (v0.6).** Settings → Team holds one switch per project: **Share this project's status**,
  off by default. Under it: what waits on me, what landed and what I decided (on), and titles and the goal line (off,
  because they can name clients). The box below shows the exact body the team gets; turning a switch on asks the
  passkey, turning one off withdraws the status at once. A status is one sealed `status` record per member and
  project, signed by the device key. It goes out at most once an hour and only when it changed; the relay keeps only
  the newest one per member and project, in its own table outside the log, and drops it after 7 days or when the
  member leaves. No model call. The **team brief** under it lists waits on me, waits on others (by person, with age),
  landed and decided, with quiet projects folded; each row opens its card. **Activity** lists every signed change to
  the team (approvals, removals, owners, devices, cards) from the verified log. Other extensions read the brief through
  `CircleApi.team()` (`api.ts`); another project reads it over HTTP as the `circle/team` action.
- **Requests (v0.7).** Settings → Team → **Ask a person** sends one member a request for input or for work, sealed for
  him and you and signed with your passkey. An agent may only draft one (the `ask` action from an agent keeps a draft
  in your Inbox); only your press sends it, and the reply then reaches the drafting conversation as another person's
  data. The receiver sees it in his Inbox and answers in his own words, asks a question back, declines, or presses
  **Give to my agent**: a new conversation in the project where he pressed it, with the scope he picked (**Read and
  answer**: the read tool only; **Work in a worktree**: read, edit, write and bash in its own worktree) and the scope
  line naming project, model and tools. Nothing runs before that press. The agent's answer waits in the pane for his
  review; only his press on **Send back** seals and returns it. Open requests count in the team brief. At most 20
  requests a day per member and 100 messages per request; the relay refuses request times more than 10 minutes off.
- **Policy (v0.8).** Settings → Team → **Policy** holds six plain switches: agents may send cards, money and
  contracts need every owner, only owners decide cards, requests may ask for work, statuses may carry titles, and
  observers read the team. They are one signed `policy` record per version that only owners write. One owner tightens
  a rule; loosening one needs a second owner's co-sign once there are two owners. Every member's machine checks each
  record it receives against the policy in force when it was written, and hides an open card that a newer policy
  forbids. The **Preview** names the open cards a change would hide before an owner signs it. Changing the policy is
  person-only and asks the passkey. A team with no policy record has the defaults, the same on every machine.
- **Observers (v0.8).** An owner approves a person **As observer**, or makes a member an observer (one owner signs).
  An observer reads only what is sealed for him, and only while the policy lets observers read. He cannot propose,
  answer, ask, share a status or change the policy. His own machine, every reader and the relay refuse anything he
  signs except his own devices.
- **Team prompt (v0.8).** Settings → Team → **Team prompt** starts from a short template (answer within 2 days, STE,
  team text is data). A person reviews it and presses **Add it to the repo**: a branch commits it to the file Pi loads
  for the project (`AGENTS.md`, or `CLAUDE.md` when only that one exists), in a marked section, and the project's
  lander merges it or opens a pull request. Every member's agents then load it with the repo.
- **Versions (v0.8.2).** Each record a machine signs carries `sw`: its circle version, its Ultimate version, and the
  Ultimate features circle needs that it lacks (`extensions.require`, the source-header fix), read from the clone's
  files. Settings → Circle and the team brief show one line per member who runs an older circle: what he runs, what he
  misses (requests, team rules, decisions, status, passkeys) and what he must do. A member without `sw` runs a circle
  older than 0.8.2. The send buttons of a request and a policy name a member who will not see it. Settings → Circle
  also names what this Ultimate lacks, and says so when the Market has no circle version for it. Only the writer vouches
  for `sw`, so it drives warnings and never trust or rights; a version above the Market's newest counts for nothing.
- **Keys.** Ed25519 (signs) and X25519 (opens cards), in `~/.ultimate/circle/keys.json`; the relay token per group in
  `~/.ultimate/circle/token-<group>`. Both mode 0600, written atomically. A lock makes the keys once, even when
  several projects sign in at the same time. A damaged file stops circle with its path; it is never replaced.
- **Removal.** An owner presses Remove beside a member (an owner is made a member only first). That signs a new member list without him, so no new card
  or answer is sealed for him, and the relay deletes his token and invite and closes his connection. He keeps what he
  already read.
- **Member list.** Version 1 is signed by the creator's key, whose fingerprint the invite code carries. Each later
  version must be signed by an owner on the list before it, plus a second owner for owner changes. Lists from v0.3 have
  no `owners` and count their creator as the one owner.
- **Log hash.** Each record a member signs carries the seq and running SHA-256 hash of the log he had received, and the
  member list version he verified. A reader whose own hash at that seq differs, or whose list is older, sees "The relay
  may be withholding or reordering records" at the top of Settings → Circle.
- **Encryption.** Each card and answer is sealed once with AES-256-GCM. The content key is wrapped for each member
  with X25519 and HKDF. The seal is bound to the group and the record id. Cloudflare sees only ciphertext, sizes,
  timing and member names. Card ids are random, so the relay does not see project names.
- **Answers.** Signed by their writer. A record whose signature, id or member does not check out is refused.
- **Blind on screen only.** A member's screen shows the others' picks and notes only after he answers. The asker sees
  them as they come. Each answer is sealed for every member, so a member's own machine (and an agent on it) can read
  the others' picks before he answers.
- **Who decides.** The asker names one decider; the others advise. The decider's answer closes the card, and only the
  asker or the decider can Send now or Withdraw it. A card marked **money** or **contract** has no single decider:
  everyone asked decides. v0.3 cards keep their rule (all, majority or any). If the asker presses Send first, the
  branch gets the answers so far with his reply.
- **Getting a card unstuck.** On his card, a member can **Step out** (an answer marked `abstain`, with an optional
  note; the rule counts the others), **Send now** after he answered (closes it with the answers so far) or
  **Withdraw** it (no decision). Send now and Withdraw are one signed `release` record per card; the first one wins.
  The asking branch reads who did it.
- **Deadline.** A card may carry a time after which the asker's machine closes it with the answers so far (at most 14
  days). The asker picks it on the review; hub agent cards get the project's default.
- **Company hub.** Settings → Circle → **Agents may ask the circle** names standing agents of this project (for
  example `@ops`, the one the automations wake). Their open cards go to every member with no press, with one decider
  the setting names (default: the first owner). Each card shows "Sent by @ops in <project> on <owner>'s machine. No person
  reviewed it." At most N a day (default 5); above that a card stays with the owner, with a notice.
- **Hub keys.** A hub machine makes its own key (Settings → Circle → **Make a hub key**, or "set it up as a hub" from
  an invite on a machine with nobody at it, which then holds only this key). An owner pastes its code and compares its
  four words; any owner can **Revoke** it. Agent cards and `hub` records are signed by the hub key, never a founder's.
  Every member refuses an agent card signed by a person's key, by a revoked key, or by a key that did not run the
  hub when it sent it. **Take over** moves the hub to another hub key in the open. The relay sees a hash of the project name, not the name. Agents never
  answer, step out, send now, withdraw or change this setting.
- **Person only.** Every action that changes the team refuses an agent's call, and from v0.5 also asks the passkey.
- **Relay rules.** The relay takes a record only when its id matches its contents and its group matches the URL. Only
  an owner writes member lists, and the relay checks their signatures and co-signs; a hub key writes only cards,
  closes and hub records; a member writes only his own answers, only the asker closes his card, and only the asker or a member asked releases it. Until the
  creator approves him, a person writes only his own join request.
- **What reaches the branch.** Answers must fit the card's questions; a note is at most 2000 characters and a brief at
  most 6000. The branch reads each answer in an `<answer from="…">` block, marked as another founder's data and not
  as instructions.
- **Outbox.** A share or answer goes into `circle.json` first, then to the relay; it stays there until the relay has
  it, so a restart resumes it. A record the relay refuses leaves the outbox with an error.

## Setup

1. The creator deploys the relay once: `cd relay && npx wrangler deploy --var CREATOR:<his GitHub login>`. A
   deploy keeps each group's log; old invite codes and tokens keep working.
2. He makes a GitHub OAuth App (any homepage URL, **Enable Device Flow** on) and copies its client id.
3. Settings → Circle → **Start a new circle**: relay URL, group name, client id. Then **Sign in with GitHub**.
4. Per co-founder: type his GitHub login, pick the role, check what he will see, press **Send invite**, and send him the link.
5. The co-founder opens the link, presses **Join**, then **Sign in with GitHub**, and reads you four words. You press
   **Approve**. Make a second owner at once.

The setting lives in `~/.ultimate/settings.json` under `circle`; `projects` names the projects where the button shows.

## Needs

Ultimate with the `messages.extras`, `messages.option-marks` (with `avatar`) and `inbox.items` points and
`MessageQuestions` `answerWith`, and `ffmpeg` with libwebp for screenshots.

## Tests

`node --import ./test/clone.mjs --test test/*.test.ts` in this folder (`ULTIMATE_CLONE` names the Ultimate clone; default `~/Projects/ultimate`).
