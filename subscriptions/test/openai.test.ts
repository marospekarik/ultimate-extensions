import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchOpenai } from "../openai.ts";
import { assemble } from "../server.ts";

const day = (s: number, ...values: number[]) => ({ start_time: s, results: values.map((value) => ({ amount: { value, currency: "usd" } })) });

test("costs pages sum to the month and today; a missing key reads add key", async () => {
  const now = Date.UTC(2026, 11, 14, 10);
  const first = Date.UTC(2026, 11, 1) / 1000;
  const today = Date.UTC(2026, 11, 14) / 1000;
  const pages = [
    { data: [day(first, 1.5, 0.5)], has_more: true, next_page: "p2" },
    { data: [day(today, 1.2)], has_more: false },
  ];
  const urls: string[] = [];
  const fake = (async (url: URL) => {
    urls.push(String(url));
    return Response.json(pages[urls.length - 1]);
  }) as unknown as typeof fetch;
  const result = await fetchOpenai("k", now, fake);
  assert.ok(result.ok);
  assert.equal(result.snapshot.month, 3.2);
  assert.equal(result.snapshot.today, 1.2);
  assert.match(urls[1], /page=p2/);

  const found = { keyed: false, openaiKeyed: false, login: false, agy: false };
  assert.equal(assemble({}, ["openai"], found, now).plans[0].setup, "add key");
  const shown = assemble({ openai: result.snapshot }, ["openai"], { ...found, openaiKeyed: true }, now, 120).plans[0];
  assert.deepEqual(shown.spend, { month: 3.2, today: 1.2, budget: 120 });
});
