import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { askInput, framePage, mapData } from "../page.ts";

const skill = join(homedir(), ".ultimate/skills/atlas");
const viewer = readFileSync(join(skill, "viewer.html"), "utf8");

test("the frame page of the pinned viewer loads nothing from the network", () => {
  const page = framePage({ viewer, data: '{"name":"x"}', title: "x atlas", elk: "var ELK=1", shim: "/*shim*/", css: "" });
  assert.doesNotMatch(page, /https?:\/\/(?!www\.w3\.org)/);
  assert.match(page, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(page, /const DATA=\{"name":"x"\}<\/script>/);
  assert.ok(page.indexOf("/*shim*/") < page.indexOf("const D = DATA"), "the shim runs before the viewer");
});

test("a viewer without a marker the page needs fails with the file to review", () => {
  assert.throws(() => framePage({ viewer: "<head></head>", data: "{}", title: "", elk: "", shim: "", css: "" }), /atlas\/page\.ts/);
});

test("map data comes out of a built atlas.html", () => {
  assert.equal(mapData('<script>const DATA={"a":"\\u003c/script>"}</script>'), '{"a":"\\u003c/script>"}');
  assert.throws(() => mapData("<html></html>"), /rebuild/);
});

test("a follow-up keeps the earlier turns and must end with the user's question", () => {
  const input = askInput([
    { role: "user", content: "MAP\nQUESTION\nWhat is it?" },
    { role: "assistant", content: "A box." },
    { role: "user", content: "Why?" },
  ]);
  assert.equal(input, "MAP\nQUESTION\nWhat is it?\n\nYOUR EARLIER ANSWER\nA box.\n\nFOLLOW-UP QUESTION\nWhy?");
  assert.throws(() => askInput([{ role: "assistant", content: "x" }]), /ending with a user turn/);
  assert.throws(() => askInput([{ role: "system", content: "x" }]), /Expected/);
});
