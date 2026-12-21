import assert from "node:assert/strict";
import { test } from "node:test";
import { unreadBrief } from "../brief.ts";

test("an unread brief shows, a read or missing one does not", () => {
  assert.deepEqual(unreadBrief({ brief: { unread: true, since: 5, count: 3 } }), { since: 5, count: 3 });
  assert.equal(unreadBrief({ brief: { unread: false, since: 5, count: 3 } }), undefined);
  assert.equal(unreadBrief(undefined), undefined);
  assert.equal(unreadBrief({ waiting: 1 }), undefined);
});
