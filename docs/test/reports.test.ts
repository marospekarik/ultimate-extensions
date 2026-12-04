import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readReport } from "../reports.ts";

async function homes() {
  const userHome = await mkdtemp(join(tmpdir(), "docs-reports-"));
  const host = { userHome, home: "/projects/hub-1" };
  const dir = join(userHome, ".ultimate", "reports", "hub-1");
  await mkdir(join(dir, "2026-12-04-cv"), { recursive: true });
  await writeFile(join(dir, "2026-12-04-cv", "letter.md"), "# Letter\n");
  await writeFile(join(userHome, ".ultimate", "secret.md"), "# Secret\n");
  return host;
}

test("a Markdown file in a report's folder opens", async () => {
  const doc = await readReport(await homes(), ".reports/2026-12-04-cv/letter.md");
  assert.equal(doc.status, "ok");
  assert.equal(doc.status === "ok" && doc.body, "# Letter\n");
});

test("a path out of the reports folder is refused", async () => {
  const host = await homes();
  await assert.rejects(readReport(host, ".reports/../secret.md"), /Not a report/);
  await assert.rejects(
    readReport(host, ".reports/2026-12-04-cv/../../secret.md"),
    /Not a report/,
  );
  await assert.rejects(readReport(host, ".reports/.history/x.md"), /Not a report/);
});
