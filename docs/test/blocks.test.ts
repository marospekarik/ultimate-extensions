import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceOffset } from "../blocks.ts";

const at = (source: string, rendered: string, after: string) =>
  sourceOffset(source, rendered, rendered.indexOf(after) + after.length);

test("a click inside a bold word lands inside the word, past the marks", () => {
  const source = "Some **bold word** here";
  const offset = at(source, "Some bold word here", "bo");
  assert.equal(source.slice(0, offset), "Some **bo");
});

test("a click in a link's text lands in the text, not in the URL", () => {
  const source = "See [the guide](https://x.dev/a) now";
  const offset = at(source, "See the guide now", "the g");
  assert.equal(source.slice(0, offset), "See [the g");
});

test("a click in a list item skips the list mark and the heading mark", () => {
  const list = "- one\n- two *items*\n- three";
  assert.equal(list.slice(0, at(list, "one\ntwo items\nthree", "two it")), "- one\n- two *it");
  const heading = "## Plan 2 1";
  assert.equal(heading.slice(0, at(heading, "Plan 2 1", "Plan 2")), "## Plan 2");
  assert.equal(sourceOffset(heading, "Plan 2 1", 0), 3);
});

test("a character missing from the source moves the caret to the end of the word", () => {
  const source = 'say "Hello" there';
  const offset = sourceOffset(source, "say \u201cHello\u201d there", "say \u201cHe".length);
  assert.equal(source.slice(0, offset), 'say "Hello"');
});

test("a click past the text ends at the end of the text", () => {
  assert.equal(sourceOffset("a **b**", "a b", 99), "a **b".length);
});
