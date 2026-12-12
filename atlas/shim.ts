/**
 * Runs inside the sandboxed Atlas frame before the viewer. The frame has an opaque origin and no network, so the shim
 * answers what the viewer asks the page for, over postMessage to the Ultimate page that holds the frame:
 * - `window.claude.use("sample")`: Ask questions go to the `atlas.ask` action.
 * - `fetch("source.json" | "diffs.json")`: read by the `atlas.file` action.
 * - `localStorage` (box positions, theme): kept in the project's UI state, seeded as `__STORE__`.
 * - the clipboard (Copy for Claude Code): the prompt goes into the docked conversation's composer instead.
 * It also adds a long press for the Ask menu on touch screens.
 */
export const SHIM = `(() => {
  const STORE = /*__STORE__*/{};
  let next = 0;
  const waiting = new Map();
  const call = (op, args) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, { resolve, reject });
    parent.postMessage({ atlas: id, op, args }, "*");
  });
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || typeof event.data.atlas !== "number") return;
    const w = waiting.get(event.data.atlas);
    if (!w) return;
    waiting.delete(event.data.atlas);
    if (event.data.error) w.reject(Object.assign(new Error(event.data.error), { code: "failed" }));
    else w.resolve(event.data.result);
  });

  const memory = { ...STORE };
  const storage = {
    getItem: (k) => (Object.hasOwn(memory, k) ? memory[k] : null),
    setItem: (k, v) => { memory[k] = String(v); parent.postMessage({ atlas: 0, op: "store", args: { key: k, value: String(v) } }, "*"); },
    removeItem: (k) => { delete memory[k]; parent.postMessage({ atlas: 0, op: "store", args: { key: k, value: null } }, "*"); },
  };
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });

  const files = { "source.json": "source", "diffs.json": "diffs" };
  const realFetch = window.fetch;
  window.fetch = (url, init) => Object.hasOwn(files, String(url))
    ? call("file", { name: files[String(url)] }).then((data) => ({ ok: true, json: async () => data }))
    : realFetch(url, init);

  const sample = (messages, options = {}) => new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) return reject(new DOMException("Stopped", "AbortError"));
    signal?.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true });
    call("ask", { messages }).then((r) => resolve({ text: r.text }), reject);
  });
  window.claude = { use: async (capability) => { if (capability === "sample") return sample; throw Object.assign(new Error("not granted"), { code: "not_granted" }); } };

  Object.defineProperty(navigator, "clipboard", { value: { writeText: (text) => call("chat", { text }) }, configurable: true });

  const relabel = () => {
    for (const b of document.querySelectorAll('#menu button[data-act="copy"]')) if (b.textContent !== "Continue in chat") b.textContent = "Continue in chat";
    for (const b of document.querySelectorAll('#menu button[data-act="tour"]')) b.remove();
    const hint = document.getElementById("hint");
    if (hint && hint.textContent.startsWith("Copied. Paste it")) hint.textContent = "Put into the chat.";
  };
  addEventListener("DOMContentLoaded", () => {
    new MutationObserver(relabel).observe(document.body, { subtree: true, childList: true, characterData: true });
    const hint = document.getElementById("hint");
    if (hint && matchMedia("(pointer: coarse)").matches) hint.textContent = "Double-tap a box to open it. Long-press a box to ask about it.";
  });

  let press = null;
  addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    clearTimeout(press?.timer);
    press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      press = null;
      document.getElementById("stage")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
    }, 550) };
  }, true);
  const cancel = (e) => { if (press && (e.type !== "pointermove" || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8)) { clearTimeout(press.timer); press = null; } };
  for (const type of ["pointermove", "pointerup", "pointercancel"]) addEventListener(type, cancel, true);
  addEventListener("contextmenu", (e) => { if (e.isTrusted && matchMedia("(pointer: coarse)").matches) e.stopImmediatePropagation(); }, true);
})();`

/** Phone layout and the parts that cannot work in a frame: Ask as a bottom sheet, one scrolling toolbar row. */
export const CSS = `#diffEd,#diffCp{display:none!important}
@media (max-width:640px){
  #ui{left:8px;right:8px;bottom:8px;overflow-x:auto;scrollbar-width:none;justify-content:flex-start}
  #ui button,#theme{flex:none;min-height:36px;padding:0 10px}
  #tl{left:8px;right:8px;bottom:56px}
  .two #cap,#cap{bottom:104px;left:8px}
  #hint{display:none}
  #ask{left:0!important;right:0;top:auto!important;bottom:0;width:100%;max-height:60vh;border-radius:12px 12px 0 0}
  #diff{left:0;right:0;top:auto;bottom:0;width:100%;height:70vh;border-radius:12px 12px 0 0}
}`
