import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "./reports.ts";
import { MAX_REWRITE, MAX_TONE, MAX_VOICE, MODES, DEFAULT_REWRITE } from "./rewrite-defaults.ts";
import type { RewriteMode, RewriteSettings } from "./rewrite-defaults.ts";

/** The project's voice guide: its path and text, read from a doc the viewer shows. */
export type VoiceFile = () => Promise<{ path: string; text: string } | null>;

type Response = { text: string; stopReason: string };
type Model = { provider: string; id: string };
type Host = {
  userHome: string;
  want<S>(api: { name: string }): S | undefined;
  modelRuntime: { getAvailableSnapshot(): Model[] };
};
type Summaries = {
  askSummaryModel(
    models: unknown,
    system: string,
    input: string,
    signal: AbortSignal,
    receipt: {
      model: { provider: string; id: string; thinking: string };
      maxTokens: number;
    },
  ): Promise<Response>;
};

const THINKING = ["off", "minimal", "low", "medium", "high"];
const TIMEOUT_MS = 60_000;

const settingsFile = (host: Pick<Host, "userHome">) =>
  join(host.userHome, ".ultimate", "docs-rewrite.json");

export async function readRewrite(
  host: Pick<Host, "userHome">,
): Promise<RewriteSettings> {
  const stored = JSON.parse(
    (await readFile(settingsFile(host), "utf8").catch(() => "{}")) || "{}",
  ) as Partial<Record<string, unknown>>;
  const value = (key: keyof RewriteSettings) => {
    const raw = stored[key];
    return (typeof raw === "string" && raw.trim()) || DEFAULT_REWRITE[key];
  };
  return {
    model: value("model"),
    ...(Object.fromEntries(MODES.map((mode) => [mode, value(mode)])) as Record<RewriteMode, string>),
  };
}

export async function saveRewrite(host: Pick<Host, "userHome">, args: unknown) {
  const input = (args ?? {}) as Record<string, unknown>;
  const keys = ["model", ...MODES] as const;
  for (const key of keys)
    if (typeof input[key] !== "string")
      throw new Error(`Expected { ${keys.join(", ")} } as strings`);
  const next = Object.fromEntries(keys.map((key) => [key, input[key]]));
  await mkdir(join(host.userHome, ".ultimate"), { recursive: true });
  await writeAtomically(settingsFile(host), JSON.stringify(next, null, 2), 0o600);
  return readRewrite(host);
}

/** The system prompt for one call: the mode's instructions, plus the target tone or the voice guide. */
export async function instructionsFor(
  settings: RewriteSettings,
  mode: RewriteMode,
  tone: unknown,
  voice: VoiceFile,
): Promise<string> {
  const base = settings[mode];
  if (mode === "tone") {
    const target = typeof tone === "string" ? tone.trim() : "";
    if (!target) throw new Error("Name the tone first, for example \"friendly and plain\"");
    if (target.length > MAX_TONE)
      throw new Error(`The tone is ${target.length} characters; the limit is ${MAX_TONE}.`);
    return `${base}\n\nTarget tone: ${target}`;
  }
  if (mode === "voice") {
    const guide = await voice();
    if (!guide)
      throw new Error(
        'This project names no voice file. Add "docs": { "voiceFile": "<path to a tracked .md>" } to .ultimate/settings.json.',
      );
    return `${base}\n\n<voice-guide path="${guide.path}">\n${guide.text.slice(0, MAX_VOICE)}\n</voice-guide>`;
  }
  return base;
}

function parseModel(value: string) {
  const colon = value.lastIndexOf(":");
  const level = colon === -1 ? undefined : value.slice(colon + 1);
  const thinking = level && THINKING.includes(level) ? level : undefined;
  const ref = thinking ? value.slice(0, colon) : value;
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1 || /\s/.test(ref))
    throw new Error(
      `The rewrite model "${value}" is not "provider/id[:thinking]". Fix it in Docs rewrite settings.`,
    );
  return {
    provider: ref.slice(0, slash),
    id: ref.slice(slash + 1),
    thinking: thinking ?? "off",
  };
}

export async function rewrite(
  host: Host,
  args: unknown,
  signal: AbortSignal,
  voice: VoiceFile,
) {
  const { mode, text, tone } = (args ?? {}) as Record<string, unknown>;
  if (!MODES.includes(mode as RewriteMode) || typeof text !== "string")
    throw new Error(`Expected { mode: ${MODES.map((m) => `'${m}'`).join(" | ")}, text, tone? }`);
  if (!text.trim()) throw new Error("Select some text first");
  if (text.length > MAX_REWRITE)
    throw new Error(
      `The selection is ${text.length} characters; the limit is ${MAX_REWRITE}. Select a shorter passage.`,
    );
  const settings = await readRewrite(host);
  const system = await instructionsFor(settings, mode as RewriteMode, tone, voice);
  const model = parseModel(settings.model);
  if (
    !host.modelRuntime
      .getAvailableSnapshot()
      .some((item) => item.provider === model.provider && item.id === model.id)
  )
    throw new Error(
      `${model.provider}/${model.id} has no login on this machine. Choose another model in Docs rewrite settings.`,
    );
  const summaries = host.want<Summaries>({ name: "conversations" });
  if (!summaries)
    throw new Error("The conversations extension is off, so no model can be called");
  const response = await summaries.askSummaryModel(
    host.modelRuntime,
    system,
    text,
    AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    { model, maxTokens: 8192 },
  );
  const result = response.text.trim();
  if (response.stopReason !== "stop" || !result)
    throw new Error(
      `The model did not finish (${response.stopReason}${response.text ? `: ${response.text.slice(0, 200)}` : ""}).`,
    );
  return { text: result, model: `${model.provider}/${model.id}` };
}
