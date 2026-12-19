# Circle

"Ask the circle" on an answer card: one press writes a brief from the asking branch, you review it, and the card goes
to every founder in the group. Each founder answers with the real card in his Inbox. The branch continues when the
rule you picked is met, with every answer in one input.

## How it works

- **Relay.** One Cloudflare Worker with one SQLite Durable Object per group (`relay/`). It keeps a log that only grows,
  refuses a second record with the same id, and pushes each new record over a WebSocket to every member who is online.
  A member who was offline catches up from the last record he saw.
- **Tokens.** One bearer token per member. The relay keeps only SHA-256 hashes (`TOKENS` secret), and a token writes
  only records in its own member's name. A token keeps strangers out; trust comes from the signatures.
- **Keys.** Each member has an Ed25519 key (signs) and an X25519 key (opens cards), in `~/.ultimate/circle/keys.json`.
- **Member list.** A signed record. Version 1 must be signed by the creator's key, whose fingerprint each member pins in
  his setting. Each later version must be signed by the creator's key on the list before it. Anything else is refused.
- **Encryption.** Each card and answer is sealed once with AES-256-GCM. The content key is wrapped for each member
  with X25519 and HKDF. The seal is bound to the group and the record id. Cloudflare sees only ciphertext, sizes,
  timing and member names.
- **Answers.** Signed by their writer. A record whose signature, id or member does not check out is refused.
- **Blind.** A member sees the others' picks and notes only after he answers. The asker sees them as they come.
- **Rule.** All (default), a majority or any one of the members asked. When it is met, the card is answered for the
  asker with every answer. If he presses Send first, the branch gets the answers so far with his reply.
- **Person only.** Brief, share and answer refuse an agent's call.

## Setting

In `~/.ultimate/settings.json`:

```json
{
  "circle": {
    "me": "my-name",
    "group": "founders",
    "relay": "https://circle-relay.<account>.workers.dev",
    "creator": "creator-name",
    "creatorFingerprint": "xxxx xxxx xxxx xxxx xxxx xxxx",
    "projects": ["my-app"]
  }
}
```

`projects` are the project names where the button shows. The first one also shows cards from projects you don't run.
The relay token goes into `~/.ultimate/circle/.env` as `CIRCLE_TOKEN=…`.

## Setup

1. Each member: `node ~/.ultimate/extensions/circle/setup.ts key`. Send the key line to the creator. Read your
   fingerprint to the others once, by voice.
2. The creator: `node setup.ts token <name>` per member. He puts the hashes into the Worker's `TOKENS` secret and gives
   each member his own token.
3. The creator: `cd relay && npx wrangler deploy`, then `npx wrangler secret put TOKENS` with `{"name": "<hash>", …}`.
4. The creator: `node setup.ts members 1 "<line>" "<line>"`. For a later change, use the next version.

## Needs

Ultimate with the `messages.extras`, `messages.option-marks` and `inbox.items` points and `MessageQuestions`
`answerWith`, and `ffmpeg` with libwebp for screenshots.

## Tests

`node --test test/*.test.ts` in this folder.
