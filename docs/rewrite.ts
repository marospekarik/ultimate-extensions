import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "./reports.ts";
import { MAX_REWRITE, MODES, DEFAULT_REWRITE } from "./rewrite-defaults.ts";
import type { RewriteMode, RewriteSettings } from "./rewrite-defaults.ts";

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
  ) as Partial<RewriteSettings>;
  return {
    model: stored.model?.trim() || DEFAULT_REWRITE.model,
    paraphrase: stored.paraphrase?.trim() || DEFAULT_REWRITE.paraphrase,
    grammar: stored.grammar?.trim() || DEFAULT_REWRITE.grammar,
  };
}

export async function saveRewrite(host: Pick<Host, "userHome">, args: unknown) {
  const { model, paraphrase, grammar } = (args ?? {}) as Record<string, unknown>;
  for (const value of [model, paraphrase, grammar])
    if (typeof value !== "string")
      throw new Error("Expected { model, paraphrase, grammar } as strings");
  const next = { model, paraphrase, grammar } as RewriteSettings;
  await mkdir(join(host.userHome, ".ultimate"), { recursive: true });
  await writeAtomically(settingsFile(host), JSON.stringify(next, null, 2), 0o600);
  return readRewrite(host);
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

export async function rewrite(host: Host, args: unknown, signal: AbortSignal) {
  const { mode, text } = (args ?? {}) as Record<string, unknown>;
  if (!MODES.includes(mode as RewriteMode) || typeof text !== "string")
    throw new Error("Expected { mode: 'paraphrase' | 'grammar', text }");
  if (!text.trim()) throw new Error("Select some text first");
  if (text.length > MAX_REWRITE)
    throw new Error(
      `The selection is ${text.length} characters; the limit is ${MAX_REWRITE}. Select a shorter passage.`,
    );
  const settings = await readRewrite(host);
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
    settings[mode as RewriteMode],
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
