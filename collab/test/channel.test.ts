import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { answerPath, differences, shortPicks, noteFor, parsePath, reminder, REMINDER_MS, sharePath } from '../cards.ts'
import type { Question, Reply, Share } from '../cards.ts'
import { cachedGet, commitAndPush, ensureClone, publicRefusal, readCards, REMOTE_REF, parseSigners } from '../channel.ts'
import type { Git } from '../channel.ts'

const questions: Question[] = [
  { ref: '1', text: 'Which channel?', kind: 'choice', options: [{ key: 'a', label: 'Git' }, { key: 'b', label: 'Relay' }] },
  { ref: '2', text: 'Ship it?', kind: 'confirm' },
]
const share: Share = {
  type: 'share', card: 'forma.cam-12-x', rev: 1, by: 'maros', to: 'vavo', project: 'forma.cam', branch: '#12',
  text: 'Pick one', questions, picks: [{ question: 'Which channel?', answer: 'Git' }], images: [], at: '2026-12-16T10:00:00Z',
}

let dir: string
let bare: string
let maros: { git: Git; key: string }
let vavo: { git: Git; key: string }
let stranger: string
const keygen = (name: string) => {
  const key = join(dir, name)
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', key])
  return { key, pub: readFileSync(`${key}.pub`, 'utf8').trim() }
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'collab-test-'))
  bare = join(dir, 'channel.git')
  execFileSync('git', ['init', '--bare', '--quiet', '--initial-branch=main', bare])
  const m = keygen('maros')
  const v = keygen('vavo')
  stranger = keygen('stranger').key
  maros = { git: await ensureClone(join(dir, 'm'), bare), key: m.key }
  vavo = { git: await ensureClone(join(dir, 'v'), bare), key: v.key }
  const founders = `maros namespaces="git" ${m.pub}\nvavo namespaces="git" ${v.pub}\n`
  await commitAndPush(maros.git, { key: m.key, name: 'maros' }, async () => ({ files: [{ path: 'founders', content: founders }], message: 'founders' }))
})
after(() => rmSync(dir, { recursive: true, force: true }))

const signers = async (git: Git) => parseSigners(await git(['show', `${REMOTE_REF}:founders`]))
const record = (r: Share | Reply) => JSON.stringify(r)

test('a share and a signed answer count; the answer reaches the other side verified', async () => {
  await commitAndPush(maros.git, { key: maros.key, name: 'maros' }, async () => ({ files: [{ path: sharePath(share.card, 1), content: record(share) }], message: 'share' }))
  const reply: Reply = { type: 'answer', card: share.card, rev: 1, by: 'vavo', answers: [{ question: 'Which channel?', answer: 'Relay' }], at: '2026-12-16T11:00:00Z' }
  await commitAndPush(vavo.git, { key: vavo.key, name: 'vavo' }, async () => ({ files: [{ path: answerPath(share.card, 2), content: record(reply) }], message: 'answer' }))
  await maros.git(['fetch', '--quiet', 'origin', `+refs/heads/main:${REMOTE_REF}`])
  const files = await readCards(maros.git, REMOTE_REF, await signers(maros.git), new Map())
  assert.deepEqual(files.map((f) => [f.path, f.ok, f.signer]), [
    [answerPath(share.card, 2), true, 'vavo'],
    [sharePath(share.card, 1), true, 'maros'],
  ])
})

test('an unsigned answer, an answer signed by a key not in founders, and one signed as someone else are refused', async () => {
  const card = 'forma.cam-13-y'
  await commitAndPush(maros.git, { key: maros.key, name: 'maros' }, async () => ({ files: [{ path: sharePath(card, 1), content: record({ ...share, card }) }], message: 'share' }))
  const forged = (n: number) => record({ type: 'answer', card, rev: 1, by: 'vavo', answers: [{ question: 'Ship it?', answer: 'Yes' }], at: `2026-12-16T12:0${n}:00Z` })
  const git = vavo.git
  await git(['fetch', '--quiet', 'origin', `+refs/heads/main:${REMOTE_REF}`])
  const unsigned = async (path: string, content: string) => {
    const tip = await git(['rev-parse', REMOTE_REF])
    const index = { GIT_INDEX_FILE: join(dir, 'idx-unsigned') }
    await git(['read-tree', tip], { env: index })
    const blob = await git(['hash-object', '-w', '--stdin'], { input: content })
    await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env: index })
    const tree = await git(['write-tree'], { env: index })
    const who = { GIT_AUTHOR_NAME: 'vavo', GIT_AUTHOR_EMAIL: 'v@x', GIT_COMMITTER_NAME: 'vavo', GIT_COMMITTER_EMAIL: 'v@x' }
    const sha = await git(['commit-tree', tree, '-p', tip, '-m', 'unsigned'], { env: who })
    await git(['push', '--quiet', 'origin', `${sha}:refs/heads/main`])
    await git(['update-ref', REMOTE_REF, sha])
  }
  await unsigned(answerPath(card, 2), forged(1))
  await commitAndPush(git, { key: stranger, name: 'vavo' }, async () => ({ files: [{ path: answerPath(card, 4), content: forged(2) }], message: 'forged key' }))
  await commitAndPush(git, { key: maros.key, name: 'maros' }, async () => ({ files: [{ path: answerPath(card, 6), content: forged(3) }], message: 'maros signs as vavo' }))
  const files = await readCards(git, REMOTE_REF, await signers(git), new Map())
  const verdict = (n: number) => files.find((f) => f.path === answerPath(card, n))
  assert.equal(verdict(2)?.ok, false)
  assert.equal(verdict(2)?.why, 'it is not signed')
  assert.equal(verdict(4)?.ok, false)
  assert.equal(verdict(4)?.why, 'its signature is not from a known key')
  assert.equal(verdict(6)?.ok, false)
  assert.equal(verdict(6)?.why, 'signed by maros, not vavo')
})

test('a public channel repository is refused; a private or local one is allowed', async () => {
  const github = (status: number, json?: { private?: boolean }) => async () => ({ status, ...(json ? { json } : {}) })
  assert.match((await publicRefusal('git@github.com:vavo/lora-pilot.git', github(200, { private: false })))!, /is public/)
  assert.equal(await publicRefusal('git@github.com:LoraPilot/ultimate-collab.git', github(404)), undefined)
  assert.equal(await publicRefusal('git@github.com:LoraPilot/ultimate-collab.git', github(200, { private: true })), undefined)
  assert.match((await publicRefusal('git@github.com:LoraPilot/ultimate-collab.git', github(500)))!, /Could not check/)
  assert.match((await publicRefusal('https://gitlab.com/x/y.git', github(404)))!, /not a GitHub repository/)
  assert.equal(await publicRefusal('/tmp/channel.git', github(500)), undefined)
})

test('the reminder shows after 24 h on a fake clock', () => {
  const at = '2026-12-16T10:00:00Z'
  const t = Date.parse(at)
  assert.equal(reminder(at, t + REMINDER_MS - 1), undefined)
  assert.equal(reminder(at, t + REMINDER_MS), 'Waiting 1 day')
  assert.equal(reminder(at, t + 3 * REMINDER_MS + 5), 'Waiting 3 days')
})

test('the branch reads both answers, and the difference when they differ', () => {
  const mine = [{ question: 'Which channel?', answer: 'Git' }, { question: 'Ship it?', answer: 'Yes' }]
  const agree = noteFor({ partner: 'vavo', messageId: 7, questions, mine, theirs: { answers: mine, at: 'now', rev: 1 } })
  assert.match(agree, /^vavo also answered message 7/)
  assert.match(agree, /1a\. Which channel\?: Git/)
  assert.match(agree, /Agree/)
  const theirs = [{ question: 'Which channel?', answer: 'Relay' }, { question: 'Ship it?', answer: 'Yes' }]
  assert.deepEqual(differences(questions, mine, theirs), ['1'])
  const differ = noteFor({ partner: 'vavo', messageId: 7, questions, mine, theirs: { answers: theirs, note: 'cheaper', at: 'now', rev: 1 } })
  assert.match(differ, /1b\. Which channel\?: Relay\n2\. Ship it\?: Yes\nNote: cheaper/)
  assert.match(differ, /They differ on 1\. .*ask the user one new card about the difference only/)
  assert.match(noteFor({ partner: 'vavo', messageId: 7, questions, mine, theirs: undefined }), /did not answer before the user sent/)
})

test('only card files parse as channel paths', () => {
  assert.deepEqual(parsePath('cards/forma.cam-1-x/share-2.json'), { card: 'forma.cam-1-x', kind: 'share', n: 2 })
  assert.deepEqual(parsePath('cards/forma.cam-1-x/share-2-0.webp'), { card: 'forma.cam-1-x', kind: 'image', n: 2 })
  assert.equal(parsePath('founders'), undefined)
  assert.equal(parsePath('cards/../x/share-1.json'), undefined)
})

test('short picks name the key and the label', () => {
  assert.equal(shortPicks(questions, [{ question: 'Which channel?', answer: 'Git' }, { question: 'Ship it?', answer: 'Yes' }]), '1a Git · Yes')
})

test('a used-up rate limit is named as such, and a kept private answer is reused', async () => {
  const repo = 'git@github.com:LoraPilot/ultimate-collab.git'
  const until = new Date(2026, 11, 17, 15, 37).getTime()
  assert.match((await publicRefusal(repo, async () => ({ status: 403, limitedUntil: until })))!, /^GitHub's rate limit is used up until 15:37/)
  const answers = [{ status: 200, json: { private: true } }, { status: 403, limitedUntil: until }]
  let calls = 0
  const get = cachedGet(async () => answers[calls++]!, 0)
  assert.equal(await publicRefusal(repo, get), undefined)
  assert.equal(await publicRefusal(repo, get), undefined)
  assert.equal(calls, 2)
  const hourly = cachedGet(async () => answers[calls++]!, 60 * 60_000)
  calls = 0
  await publicRefusal(repo, hourly)
  await publicRefusal(repo, hourly)
  assert.equal(calls, 1)
})
