import assert from "node:assert/strict";
import { test } from "node:test";
import { videoPath } from "../links.ts";

test("a link to a local or report video plays inline, an external one stays a link", () => {
  assert.equal(
    videoPath("2026-12-17-clip/clip.mp4", ".reports/2026-12-17-x.md"),
    ".reports/2026-12-17-clip/clip.mp4",
  );
  assert.equal(videoPath("demo.WEBM", "docs/a.md"), "docs/demo.WEBM");
  assert.equal(videoPath("/media/b.mov", "docs/a.md"), "media/b.mov");
  assert.equal(videoPath("https://example.com/clip.mp4", "docs/a.md"), undefined);
  assert.equal(videoPath("//example.com/clip.mp4", "docs/a.md"), undefined);
  assert.equal(videoPath("shot.png", "docs/a.md"), undefined);
});
