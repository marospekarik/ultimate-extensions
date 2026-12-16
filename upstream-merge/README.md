# Upstream merge

Merge `origin/main` into the Ultimate clone with one press and no agent. A clean merge lands through the lander's checks and costs nothing. Only a range that needs judgment goes to @ultimate.

## Where

A `merge N` chip in the status line, shown only while the clone is behind `origin/<branch>` or a merge is under way. ⌘K → "Merge upstream now" opens it. It shows the newest upstream commits, why the range needs @ultimate (if it does) and the last press. Outside the Ultimate clone it shows nothing.

## What Merge now does

1. It fetches `origin/<branch>` and checks the range.
2. It hands the range to @ultimate, with the same input as the update item's "Update with @ultimate", when the range has any of these:
   - a conflict that `git merge-tree --write-tree` predicts;
   - a new `migrations/*.md` guide;
   - a Pi change: an `@earendil-works/*` line in `package.json`, or `patches/`;
   - a deleted extension folder;
   - a change in `bin/` (only a supervisor restart applies it);
   - a change in `web/`, `extensions/ui/` or `shared/extension-api.ts`, which personal extensions build on.
3. Otherwise it creates an ownerless branch "Upstream merge: N commits" with a worktree, configured as a `coordinator` on the `fast` family. It runs `git merge --no-edit origin/<branch>` there and calls `WorkspacesApi.submit` with divergence "None: clean upstream merge, no agent". No model runs.
4. The lander runs its checks, fast-forwards `main` and pushes. It concludes the branch, and @ultimate gets one quiet note (no wake) with the landed sha.
5. If a check fails, the lander wakes the branch with the failure, so its `fast` model runs only then. If the merge or the submit itself fails, the branch also wakes with the reason.

It refuses while a merge branch is still under way or the lander has a submission of this clone queued. Merge now is a person's action; an agent that calls it gets an error.

## Files

- `range.ts`: the handover rules (`handover`), on Node built-ins only.
- `server.ts`: the `state` and `merge` actions, the merge task and the landed and failed reactors.
- `web.solid.tsx`: the chip, the ⌘K command and the two transcript lines.
- `test/range.test.ts`: `node --test test/range.test.ts`.

It needs `submit` in the `WorkspacesApi` contract (Ultimate `7cfe014`).
