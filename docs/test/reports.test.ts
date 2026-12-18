import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashOf } from "../doc.ts";
import {
  history,
  readReport,
  reportDownload,
  reports,
  version,
  writeReport,
} from "../reports.ts";

async function homes() {
  const userHome = await mkdtemp(join(tmpdir(), "docs-reports-"));
  const host = { userHome, home: "/projects/hub-1" };
  const dir = join(userHome, ".ultimate", "reports", "hub-1");
  await mkdir(join(dir, "2026-12-04-cv"), { recursive: true });
  await writeFile(join(dir, "2026-12-04-cv", "letter.md"), "# Letter\n");
  await mkdir(join(dir, "2026-12-05-cv"), { recursive: true });
  await writeFile(join(dir, "2026-12-05-cv", "letter.md"), "# Other\n");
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

test("editing a nested Markdown file saves it and keeps the earlier version", async () => {
  const host = await homes();
  const path = ".reports/2026-12-04-cv/letter.md";
  await writeReport(host, path, "# Letter v2\n", hashOf("# Letter\n"));
  const doc = await readReport(host, path);
  assert.equal(doc.status === "ok" && doc.body, "# Letter v2\n");
  const versions = await history(host, path);
  assert.equal(versions.length, 1);
  assert.deepEqual(await version(host, path, versions[0].id), {
    text: "# Letter\n",
  });
  assert.deepEqual(await history(host, ".reports/2026-12-05-cv/letter.md"), []);
});

test("a write out of the reports folder is refused", async () => {
  const host = await homes();
  const secret = join(host.userHome, ".ultimate", "secret.md");
  for (const path of [
    ".reports/../secret.md",
    ".reports/2026-12-04-cv/../../secret.md",
    ".reports/.history/x.md",
  ])
    await assert.rejects(
      writeReport(host, path, "# Owned\n", hashOf("# Secret\n")),
      /Not a report/,
    );
  assert.equal(await readFile(secret, "utf8"), "# Secret\n");
});

test("a report lists the Markdown and PDF files of its own folder only", async () => {
  const host = await homes();
  const dir = join(host.userHome, ".ultimate", "reports", "hub-1");
  await writeFile(join(dir, "2026-12-04-cv.md"), "# CV\n");
  const own = join(dir, "2026-12-04-cv");
  await writeFile(join(own, "signed.pdf"), "%PDF");
  await writeFile(join(own, "page.html"), "<p>");
  await writeFile(join(own, ".hidden.md"), "# H\n");
  await mkdir(join(own, "fonts"));
  await writeFile(join(own, "fonts", "deep.md"), "# Deep\n");
  const listed = (await reports(host)).reports;
  assert.deepEqual(listed.map((report) => report.path), [".reports/2026-12-04-cv.md"]);
  assert.deepEqual(listed[0].nested, [
    ".reports/2026-12-04-cv/letter.md",
    ".reports/2026-12-04-cv/signed.pdf",
  ]);
});

test("autosaves in one edit session keep one earlier version, a new session adds one", async () => {
  const host = await homes();
  const path = ".reports/2026-12-04-cv/letter.md";
  let base = hashOf("# Letter\n");
  for (const text of ["# A\n", "# AB\n", "# ABC\n"])
    base = (await writeReport(host, path, text, base, "one")).hash;
  const versions = await history(host, path);
  assert.equal(versions.length, 1);
  assert.deepEqual(await version(host, path, versions[0].id), { text: "# Letter\n" });
  base = (await writeReport(host, path, "# Next\n", base, "two")).hash;
  assert.equal((await history(host, path)).length, 2);
});

test("Cancel puts back the text from the start of the session without a new version", async () => {
  const host = await homes();
  const path = ".reports/2026-12-04-cv/letter.md";
  let base = hashOf("# Letter\n");
  base = (await writeReport(host, path, "# Draft\n", base, "one")).hash;
  await writeReport(host, path, "# Letter\n", base, "one");
  const doc = await readReport(host, path);
  assert.equal(doc.status === "ok" && doc.body, "# Letter\n");
  assert.equal((await history(host, path)).length, 1);
});

test("an autosave refuses a file an agent changed", async () => {
  const host = await homes();
  const path = ".reports/2026-12-04-cv/letter.md";
  await assert.rejects(
    writeReport(host, path, "# Mine\n", hashOf("# Old\n"), "one"),
    /changed since you opened it/,
  );
});

test("a zip in a report's folder lists as a download, and only inside the folder", async () => {
  const host = await homes();
  const dir = join(host.userHome, ".ultimate", "reports", "hub-1");
  await writeFile(join(dir, "2026-12-04-cv.md"), "# CV\n");
  await writeFile(join(dir, "2026-12-04-cv", "bundle.zip"), "PK");
  await writeFile(join(dir, "2026-12-04-cv", "run.sh"), "echo");
  const [report] = (await reports(host)).reports;
  assert.deepEqual(report?.nested, [".reports/2026-12-04-cv/letter.md"]);
  assert.deepEqual(report?.downloads, [".reports/2026-12-04-cv/bundle.zip"]);
  assert.ok(await reportDownload(host, ".reports/2026-12-04-cv/bundle.zip"));
  await assert.rejects(reportDownload(host, ".reports/../secret.zip"), /Not a report download/);
  await assert.rejects(reportDownload(host, ".reports/2026-12-04-cv/run.sh"), /Not a download/);
});
