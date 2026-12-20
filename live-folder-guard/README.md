Refuses every `write` and `edit` call whose path is inside the live `~/.ultimate/extensions/` folder, in every conversation, @ultimate included. The live folder rebuilds and reloads every open tab on each save, so a personal extension is edited in a worktree (`~/.ultimate/skills/preview-personal-extension`) and the live folder changes only at the merge. Merges use git, so they still work.

The refusal says: "Personal extensions are edited in a worktree: follow ~/.ultimate/skills/preview-personal-extension (git -C ~/.ultimate/extensions worktree add …). The live folder changes only at the merge."

Known gap: `bash` writes (`cat >`, `sed -i`, `cp`) are not checked.

Personal extension: `~/.ultimate/extensions/live-folder-guard/`. Test: `node --test live-folder-guard/test/guard.test.ts`.
