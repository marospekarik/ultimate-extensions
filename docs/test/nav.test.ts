import assert from "node:assert/strict";
import { test } from "node:test";

Object.defineProperty(globalThis, "location", {
  value: new URL("https://example.test/?doc=a.md"),
  configurable: true,
});
const { nav, notify, openDoc, subscribe, clearAnchor, scrollPosition } =
  await import("../nav.ts");

test("a same-file heading jump takes precedence over late scroll restoration", () => {
  const saved = scrollPosition(700);
  assert.equal(saved, 700);
  openDoc("a.md", "heading");
  nav.anchor = { hash: nav.requested!.hash };
  nav.requested = undefined;
  notify();
  assert.equal(scrollPosition(saved), undefined);
});

test("selecting a file clears the previous heading and restores the new file's position", () => {
  nav.anchor = { hash: "heading" };
  let hash = nav.anchor.hash;
  const unsubscribe = subscribe(() => {
    hash = nav.anchor.hash;
  });
  try {
    clearAnchor();
    assert.equal(hash, "");
    assert.equal(scrollPosition(200), 200);
    assert.equal(scrollPosition(0), 0);
  } finally {
    unsubscribe();
  }
});
