import assert from "node:assert/strict";
import { test } from "node:test";
import { groups } from "../antigravity.ts";

const answer = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.9500080943107605, reset_time: "2026-12-16T09:01:21Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.86, reset_time: "2026-12-09T14:01:21Z" },
          ],
        },
        { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 }] },
      ],
    },
  },
};

test("agy usage becomes a 5h-then-week window list per group, used = 1 - remaining", () => {
  const found = groups(answer);
  assert.deepEqual(
    found.map((group) => [group.name, group.windows.map((w) => [w.label, Math.round(w.used * 100)])]),
    [
      ["Gemini Models", [["5h", 14], ["week", 5]]],
      ["Claude and GPT models", [["week", 0]]],
    ],
  );
  assert.equal(found[0].windows[1].resetsAt, Date.parse("2026-12-16T09:01:21Z"));
  assert.equal(found[1].windows[0].resetsAt, undefined);
  assert.deepEqual(groups({}), []);
});
