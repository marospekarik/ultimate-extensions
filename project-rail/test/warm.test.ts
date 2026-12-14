import assert from "node:assert/strict";
import { test } from "node:test";
import { warmAt } from "../warm.ts";

const ping = (at: string, data: Record<string, unknown> = { read: 1, written: 0 }) => ({ at, data });

test("a ping after the last answer keeps the cache warm from the ping", () => {
  const answered = Date.parse("2026-12-14T10:00:00Z");
  assert.equal(warmAt(answered, [ping("2026-12-14T10:54:00Z")]), Date.parse("2026-12-14T10:54:00Z"));
});

test("a failed ping does not count, and an older ping loses to the answer", () => {
  const answered = Date.parse("2026-12-14T10:00:00Z");
  assert.equal(warmAt(answered, [ping("2026-12-14T10:54:00Z", { error: "x" })]), answered);
  assert.equal(warmAt(answered, [ping("2026-12-14T09:00:00Z")]), answered);
});

test("without an answer or a ping the project has no warm time", () => {
  assert.equal(warmAt(undefined, []), undefined);
});
