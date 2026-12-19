import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { instructionsFor, readRewrite, saveRewrite } from "../rewrite.ts";
import { DEFAULT_REWRITE, MODES } from "../rewrite-defaults.ts";

const noVoice = async () => null;

test("tone mode needs a tone and appends it", async () => {
  await assert.rejects(instructionsFor(DEFAULT_REWRITE, "tone", " ", noVoice), /Name the tone/);
  const system = await instructionsFor(DEFAULT_REWRITE, "tone", "warm", noVoice);
  assert.ok(system.startsWith(DEFAULT_REWRITE.tone));
  assert.ok(system.endsWith("Target tone: warm"));
});

test("voice mode needs a voice file and wraps it as reference", async () => {
  await assert.rejects(instructionsFor(DEFAULT_REWRITE, "voice", undefined, noVoice), /voiceFile/);
  const system = await instructionsFor(DEFAULT_REWRITE, "voice", undefined, async () => ({
    path: "wiki/voice.md",
    text: "No em dashes.",
  }));
  assert.match(system, /<voice-guide path="wiki\/voice.md">\nNo em dashes.\n<\/voice-guide>$/);
});

test("other modes use their own instructions only", async () => {
  for (const mode of ["paraphrase", "grammar", "shorten"] as const)
    assert.equal(await instructionsFor(DEFAULT_REWRITE, mode, "ignored", noVoice), DEFAULT_REWRITE[mode]);
});

test("settings keep every mode, and an old file without the new modes gets defaults", async () => {
  const userHome = await mkdtemp(join(tmpdir(), "docs-rewrite-"));
  const saved = await saveRewrite({ userHome }, { ...DEFAULT_REWRITE, shorten: "Cut it." });
  assert.equal(saved.shorten, "Cut it.");
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(userHome, ".ultimate/docs-rewrite.json"), "utf8"))).sort(), ["model", ...MODES].sort());
  await assert.rejects(saveRewrite({ userHome }, { model: "a/b", paraphrase: "", grammar: "" }), /as strings/);
  const old = await mkdtemp(join(tmpdir(), "docs-rewrite-"));
  await saveRewrite({ userHome: old }, { ...DEFAULT_REWRITE });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(old, ".ultimate/docs-rewrite.json"), JSON.stringify({ model: "x/y", paraphrase: "P" }));
  const read = await readRewrite({ userHome: old });
  assert.equal(read.paraphrase, "P");
  assert.equal(read.voice, DEFAULT_REWRITE.voice);
});
