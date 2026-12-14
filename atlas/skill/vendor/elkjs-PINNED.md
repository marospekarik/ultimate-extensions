# elkjs, pinned

- Source: npm `elkjs@0.9.3` (published 2024-04-16), `lib/elk.bundled.js` only, with its `LICENSE.md` (EPL-2.0).
- Integrity of the npm tarball: sha512-f/ZeWvW/BCXbhGEf1Ujp29EASo/lk1FDnETgNKwJrsVvGZhUWCZyg3xLJjAsxfOmt8KjswHmI5EwCQcPMpOYhQ==
- sha256 of `elk.bundled.js`: b0745abd7f23cd91690a1587e377edbe19fd7233c783300290936720546216d4
- Kept here so a preview, which copies the skill folder, has it too. Used by the `atlas` extension: it inlines the file into the Atlas viewer instead of loading it from cdn.jsdelivr.net.
- The file makes no network calls. It creates a Worker only when you give it a worker URL, and Atlas does not.
