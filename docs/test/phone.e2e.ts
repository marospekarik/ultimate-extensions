import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { homedir } from "node:os";
import type { Browser, Page } from "playwright-core";

const { chromium, devices } = (await import(
  `${homedir()}/Projects/ultimate/node_modules/playwright-core/index.mjs`
)) as typeof import("playwright-core");

const base = process.env.DOCS_URL;
if (!base)
  throw new Error(
    "Set DOCS_URL to a running Ultimate with this Docs extension, e.g. a preview from ~/.ultimate/skills/preview-personal-extension",
  );

let browser: Browser;
let page: Page;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  browser = await chromium.launch({
    executablePath:
      process.env.ULTIMATE_CHROMIUM ??
      `${homedir()}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
  });
});
after(() => browser.close());

async function open(doc: string) {
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 412, height: 860 },
  });
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "webdriver", { get: () => false }),
  );
  page = await context.newPage();
  await page.goto(`${base}/?doc=${doc}`);
  await page.waitForSelector("[data-docs-body]");
  await page.evaluate(() =>
    fetch("/api/ui", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ops: [{ key: "ext.docs.comments", value: {} }] }),
    }),
  );
  await wait(800);
}

async function switchAway() {
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.tap("[data-ui='phone-bottom-bar'] [data-surface='board']");
  await wait(800);
  await page.tap("[data-ui='phone-bottom-bar'] [data-surface='docs']");
  await page.waitForSelector("main .max-w-3xl > *");
  await wait(800);
}

async function selectText(paragraph: number) {
  await page.evaluate((index) => {
    const node = document.querySelectorAll("[data-docs-markdown] p")[index]
      .firstChild!;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 12);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  }, paragraph);
  await page.tap("button[aria-label='Comment on selection']");
  await page.waitForSelector("textarea[aria-label='Comment text']");
}

const pending = () => page.locator("[aria-label^='Delete comment']").count();

test("a tap on Add comment while the keyboard is up adds the comment", async () => {
  await open("CONTRIBUTING.md");
  await selectText(0);
  await page.tap("textarea[aria-label='Comment text']");
  await page.keyboard.type("first");
  const box = (await page
    .getByRole("button", { name: "Add comment" })
    .boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + 4);
  await wait(400);
  assert.equal(await pending(), 1);
  await page.context().close();
});

test("a second selection starts a new comment instead of rewriting the open one", async () => {
  await open("CONTRIBUTING.md");
  await selectText(0);
  await page.tap("textarea[aria-label='Comment text']");
  await page.keyboard.type("first");
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await selectText(1);
  assert.equal(
    await page.locator("textarea[aria-label='Comment text']").inputValue(),
    "",
  );
  assert.equal(await pending(), 1);
  await page.context().close();
});

test("an unsent comment draft survives a switch to the Inbox and back", async () => {
  await open("CONTRIBUTING.md");
  await selectText(0);
  await page.tap("textarea[aria-label='Comment text']");
  await page.keyboard.type("half written");
  await switchAway();
  const composer = page.locator("textarea[aria-label='Comment text']");
  assert.equal(await composer.count(), 1);
  assert.equal(await composer.inputValue(), "half written");
  await page.context().close();
});

test("the editor's caret is drawn at the size of the text you see", async () => {
  await open("README.md");
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  await wait(800);
  await page.locator("main .cursor-text").nth(1).tap();
  const sizes = await page.evaluate(() => {
    const area = document.querySelector<HTMLTextAreaElement>(
      "textarea[aria-label='Edit block']",
    )!;
    return [
      getComputedStyle(area).fontSize,
      getComputedStyle(area.previousElementSibling!).fontSize,
    ];
  });
  assert.equal(sizes[0], sizes[1]);
  await page.context().close();
});

test("Enter in a list keeps the caret on the new item", async () => {
  await open("README.md");
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  await wait(800);
  await page.locator("main .cursor-text:has(li)").first().tap();
  const area = page.locator("textarea[aria-label='Edit block']");
  const at = await area.evaluate((element: HTMLTextAreaElement) => {
    const end = element.value.indexOf("\n");
    const at = end < 0 ? element.value.length : end;
    element.setSelectionRange(at, at);
    return at;
  });
  await page.keyboard.press("Enter");
  await page.keyboard.type("new");
  const value = await area.inputValue();
  assert.equal(value.slice(at, at + 6), "\n- new");
  assert.equal(
    await area.evaluate((element: HTMLTextAreaElement) => element.selectionStart),
    at + 6,
  );
  await page.context().close();
});

test("an open edit survives a switch to the Inbox and back", async () => {
  await open("CONTRIBUTING.md");
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  await wait(800);
  await page.locator("main .cursor-text").nth(1).tap();
  await page.keyboard.type(" typed");
  await switchAway();
  assert.ok(await page.getByRole("button", { name: "Revert editing" }).count());
  await page.getByRole("button", { name: "Revert editing" }).tap();
  await wait(1500);
  await page.context().close();
});
