import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { hashOf, parsed } from "./doc.ts";
import {
  ARCHIVE,
  DAY,
  downloadType,
  HISTORY,
  isNested,
  isPdf,
  KEEP_DAYS,
  MAX_BYTES,
  REPORTS,
} from "./limits.ts";
import type { Doc, Report, Version } from "./refs.ts";

export type Homes = { userHome: string; home: string };

const absent = (error: unknown): undefined => {
  const code = (error as { code?: string } | null)?.code;
  if (code === "ENOENT" || code === "ENOTDIR") return undefined;
  throw error;
};

export const reportsDir = (host: Homes) =>
  join(host.userHome, ".ultimate", "reports", basename(host.home));

const reportName = (name: string) =>
  /\.(md|pdf)$/i.test(name) && !name.startsWith(".") && !/[/\\]/.test(name);

const realDir = (host: Homes) => realpath(reportsDir(host)).catch(absent);

const ownName = (name: string) =>
  reportName(name) ||
  (downloadType(name) !== undefined && !name.startsWith(".") && !/[/\\]/.test(name));

async function reportFiles(dir: string, accept = reportName) {
  const items = await readdir(dir, { withFileTypes: true }).catch(
    (error: unknown) => {
      absent(error);
      return [];
    },
  );
  const files = [];
  for (const item of items) {
    if (!item.isFile() || !accept(item.name)) continue;
    const stat = await lstat(join(dir, item.name)).catch(absent);
    if (stat?.isFile())
      files.push({ name: item.name, size: stat.size, modified: stat.mtimeMs });
  }
  return files;
}

export async function reports(
  host: Homes,
): Promise<{ folder: string; reports: Report[] }> {
  const folder = `~${reportsDir(host).slice(host.userHome.length)}/`;
  const dir = await realDir(host);
  if (!dir) return { folder, reports: [] };
  const fresh = await Promise.all(
    (await reportFiles(dir)).map(async (file) => {
      const own = /\.md$/i.test(file.name)
        ? await reportFiles(
            join(dir, file.name.replace(/\.md$/i, "")),
            ownName,
          )
        : [];
      const inFolder = (names: typeof own) =>
        names
          .map(({ name }) => `${REPORTS}${file.name.replace(/\.md$/i, "")}/${name}`)
          .toSorted();
      return {
        path: `${REPORTS}${file.name}`,
        size: file.size,
        modified: file.modified,
        archived: false,
        expires: file.modified + KEEP_DAYS * DAY,
        nested: inFolder(own.filter(({ name }) => reportName(name))),
        downloads: inFolder(own.filter(({ name }) => !reportName(name))),
      };
    }),
  );
  const kept = (await reportFiles(join(dir, "archive"))).map((file) => ({
    path: `${ARCHIVE}${file.name}`,
    size: file.size,
    modified: file.modified,
    archived: true,
  }));
  const newest = (a: Report, b: Report) => b.modified - a.modified;
  return {
    folder,
    reports: [...fresh.toSorted(newest), ...kept.toSorted(newest)],
  };
}

export async function reportFile(host: Homes, path: string) {
  const match = /^\.reports\/(archive\/)?([^/]+)$/.exec(path);
  if (!match || !reportName(match[2])) throw new Error(`Not a report: ${path}`);
  const dir = await realDir(host);
  if (!dir) return undefined;
  const file = join(dir, match[1] ? "archive" : "", match[2]);
  const stat = await lstat(file).catch(absent);
  if (!stat?.isFile() || !file.startsWith(dir + sep)) return undefined;
  if ((await realpath(file).catch(absent)) !== file) return undefined;
  return { file, name: match[2], archived: Boolean(match[1]), stat };
}

async function nestedFile(host: Homes, path: string, kind: string) {
  const rel = path.slice(REPORTS.length).split("/");
  if (rel.some((part) => !part || part.startsWith(".") || /[\\]/.test(part)))
    throw new Error(`Not a report ${kind}: ${path}`);
  const dir = await realDir(host);
  if (!dir) return undefined;
  const file = join(dir, ...rel);
  const stat = await lstat(file).catch(absent);
  if (!stat?.isFile() || !file.startsWith(dir + sep)) return undefined;
  if ((await realpath(file).catch(absent)) !== file) return undefined;
  return { file, stat };
}

export const reportImage = (host: Homes, path: string) =>
  nestedFile(host, path, "image");

export async function reportDownload(host: Homes, path: string) {
  if (!downloadType(path)) throw new Error(`Not a download: ${path}`);
  return nestedFile(host, path, "download");
}

export async function nestedReport(host: Homes, path: string) {
  if (!reportName(path.split("/").pop()!))
    throw new Error(`Not a report: ${path}`);
  return nestedFile(host, path, "file");
}

async function editable(host: Homes, path: string) {
  if (!isNested(path)) return reportFile(host, path);
  const found = await nestedReport(host, path);
  const name = path.slice(REPORTS.length);
  return found && { ...found, name, archived: false };
}

export type Promoted = { path: string; url?: string; commit?: string; at: number };

const promotedFile = (dir: string, name: string) =>
  join(dir, ".promoted", `${name}.json`);

export async function promotedOf(
  host: Homes,
  path: string,
): Promise<Promoted | null> {
  if (isNested(path)) return null;
  const found = await reportFile(host, path);
  const dir = await realDir(host);
  if (!found || !dir) return null;
  const text = await readFile(promotedFile(dir, found.name), "utf8").catch(
    absent,
  );
  return text ? (JSON.parse(text) as Promoted) : null;
}

export async function markPromoted(
  host: Homes,
  path: string,
  record: Promoted,
) {
  const found = await reportFile(host, path);
  const dir = await realDir(host);
  if (!found || !dir) throw new Error(`No report ${path}`);
  await mkdir(join(dir, ".promoted"), { recursive: true });
  await writeFile(
    promotedFile(dir, found.name),
    JSON.stringify(record),
  );
}

export async function readReport(host: Homes, requested: string): Promise<Doc> {
  if (isNested(requested)) {
    const found = await nestedReport(host, requested);
    if (!found) return { status: "missing", path: requested };
    return readFound(requested, found.file, found.stat);
  }
  const archived = `${ARCHIVE}${requested.slice(REPORTS.length)}`;
  const moved = requested.startsWith(ARCHIVE) ? undefined : archived;
  const found =
    (await reportFile(host, requested)) ??
    (moved ? await reportFile(host, moved) : undefined);
  const path = found?.archived ? `${ARCHIVE}${found.name}` : requested;
  if (!found) return { status: "missing", path };
  return readFound(path, found.file, found.stat);
}

async function readFound(
  path: string,
  file: string,
  stat: { size: number; mtimeMs: number },
): Promise<Doc> {
  if (isPdf(path))
    return { status: "pdf", path, size: stat.size, modified: stat.mtimeMs };
  if (stat.size > MAX_BYTES) return { status: "tooLarge", path, size: stat.size };
  return parsed(path, await readFile(file, "utf8"), stat.size, stat.mtimeMs);
}

export async function keep(host: Homes, path: string) {
  const found = await reportFile(host, path);
  if (!found) throw new Error(`No report ${path}`);
  if (found.archived) return { path };
  const archive = join(reportsDir(host), "archive");
  await mkdir(archive, { recursive: true });
  const real = await realpath(archive);
  if (real !== join((await realDir(host))!, "archive"))
    throw new Error("archive/ is not a folder inside the reports folder");
  const target = join(real, found.name);
  if (await lstat(target).catch(absent))
    throw new Error(`archive/${found.name} already exists`);
  await rename(found.file, target);
  return { path: `${ARCHIVE}${found.name}` };
}

export async function deleteReport(host: Homes, path: string) {
  const found = await reportFile(host, path);
  if (!found) throw new Error(`No report ${path}`);
  await unlink(found.file);
  const dir = (await realDir(host))!;
  await rm(promotedFile(dir, found.name), { force: true });
  const twin = `${found.archived ? REPORTS : ARCHIVE}${found.name}`;
  if (!(await reportFile(host, twin)))
    await rm(await confinedHistory(dir, found.name), {
      recursive: true,
      force: true,
    });
  return { path };
}

export async function sweep(host: Homes, now: number) {
  const dir = await realDir(host);
  const deleted: string[] = [];
  if (!dir) return { deleted };
  for (const file of await reportFiles(dir)) {
    if (file.modified >= now - KEEP_DAYS * DAY) continue;
    await unlink(join(dir, file.name)).then(
      async () => {
        deleted.push(file.name);
        await rm(historyDir(dir, file.name), { recursive: true, force: true });
      },
      (error: unknown) => {
        if ((error as { code?: string } | null)?.code !== "ENOENT") throw error;
      },
    );
  }
  return { deleted };
}

const historyDir = (dir: string, key: string) =>
  key.includes("/")
    ? join(dir, ".history", ".folders", ...key.replace(/\.md$/i, "").split("/"))
    : join(dir, ".history", key.replace(/\.md$/i, ""));

const versionId = /^[0-9TZ]+(?:-[0-9TZ]+)*-[0-9a-f]{4}\.md$/;

export async function writeAtomically(
  file: string,
  text: string,
  mode: number,
) {
  const temp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, text, { flag: "wx", mode });
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(absent);
    throw error;
  }
}

export function checkSave(text: unknown, base: unknown, current: string) {
  if (typeof text !== "string" || typeof base !== "string")
    throw new Error("Expected { path, text, base }");
  if (Buffer.byteLength(text) > MAX_BYTES)
    throw new Error("The doc is over 1 MB");
  if (hashOf(current) !== base)
    throw new Error(
      "The doc changed since you opened it. Discard your draft and open it again.",
    );
  return text;
}

async function confinedHistory(dir: string, name: string) {
  const target = historyDir(dir, name);
  const real = await realpath(target).catch(absent);
  if (real !== undefined && real !== target)
    throw new Error("history folder is not inside the reports folder");
  return target;
}

async function snapshotDir(host: Homes, name: string) {
  const dir = (await realDir(host))!;
  const history = join(dir, ".history");
  await mkdir(history, { recursive: true });
  const stat = await lstat(history);
  if (!stat.isDirectory() || (await realpath(history)) !== history)
    throw new Error(".history is not a folder inside the reports folder");
  const target = historyDir(dir, name);
  await mkdir(target, { recursive: true });
  if ((await realpath(target)) !== target)
    throw new Error("history folder is not inside the reports folder");
  return target;
}

const stored = new Map<string, string>();

export async function writeReport(
  host: Homes,
  path: string,
  text: unknown,
  base: unknown,
  session?: unknown,
) {
  const found = await editable(host, path);
  if (!found) throw new Error(`No report ${path}`);
  if (found.archived) throw new Error("Kept reports are read-only");
  if (isPdf(found.name)) throw new Error("PDFs are not editable");
  const current = await readFile(found.file, "utf8");
  const next = checkSave(text, base, current);
  if (next === current) return { hash: hashOf(current) };
  const key = `${found.archived}:${found.name}`;
  const again = typeof session === "string" && stored.get(key) === session;
  if (!again) {
    const target = await snapshotDir(host, found.name);
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 4)}.md`;
    await writeAtomically(join(target, id), current, 0o644);
    const old = (await readdir(target))
      .filter((n) => versionId.test(n))
      .toSorted();
    for (const name of old.slice(0, Math.max(0, old.length - HISTORY)))
      await unlink(join(target, name));
    if (typeof session === "string") stored.set(key, session);
  }
  await writeAtomically(found.file, next, found.stat.mode);
  return { hash: hashOf(next) };
}

export async function history(host: Homes, path: string): Promise<Version[]> {
  const found = await editable(host, path);
  const dir = await realDir(host);
  if (!found || !dir) return [];
  const target = await confinedHistory(dir, found.name);
  const names = await readdir(target).catch((error: unknown) => {
    absent(error);
    return [] as string[];
  });
  const versions: Version[] = [];
  for (const name of names
    .filter((n) => versionId.test(n))
    .toSorted()
    .reverse()) {
    const stat = await lstat(join(target, name));
    if (stat.isFile())
      versions.push({ id: name, at: stat.mtimeMs, size: stat.size });
  }
  return versions;
}

export async function version(host: Homes, path: string, id: unknown) {
  if (typeof id !== "string" || !versionId.test(id))
    throw new Error("Not a version");
  const found = await editable(host, path);
  const dir = await realDir(host);
  if (!found || !dir) throw new Error(`No report ${path}`);
  const file = join(await confinedHistory(dir, found.name), id);
  const stat = await lstat(file).catch(absent);
  if (!stat?.isFile()) throw new Error("No such version");
  return { text: await readFile(file, "utf8") };
}
