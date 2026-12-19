/** @jsxImportSource @solidjs/web */
import {
  CheckIcon,
  EllipsisIcon,
  Loader2Icon,
  MicVocalIcon,
  ScissorsIcon,
  SlidersHorizontalIcon,
  SpellCheckIcon,
  WandSparklesIcon,
} from "@lucide/solid";
import { createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import { Button } from "@/components/ui/button.solid.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog.solid.tsx";
import { Form } from "@/components/ui/form.solid.tsx";
import { Input, Textarea } from "@/components/ui/input.solid.tsx";
import { Dynamic } from "@solidjs/web";
import { api, cn, touchKeyboard, useAction, useDialog } from "@/sdk/solid";
import { wordDiff } from "./diff.ts";
import type { Piece } from "./diff.ts";
import { RewriteAction, RewriteSaveAction, RewriteSettingsAction } from "./refs.ts";
import { DEFAULT_REWRITE, MODES } from "./rewrite-defaults.ts";
import type { RewriteMode, RewriteSettings } from "./rewrite-defaults.ts";

export const rewriteSettingsDialog = "docs.rewrite-settings";

export type Job = {
  mode: RewriteMode;
  index: number;
  start: number;
  end: number;
  text: string;
};

const label: Record<RewriteMode, string> = {
  paraphrase: "Paraphrase",
  grammar: "Fix grammar",
  shorten: "Shorten",
  tone: "Tone",
  voice: "Fix to voice",
};

const running: Record<RewriteMode, string> = {
  paraphrase: "Paraphrasing…",
  grammar: "Fixing grammar…",
  shorten: "Shortening…",
  tone: "Changing the tone…",
  voice: "Fixing to the voice guide…",
};

const icon: Record<RewriteMode, typeof WandSparklesIcon> = {
  paraphrase: WandSparklesIcon,
  grammar: SpellCheckIcon,
  shorten: ScissorsIcon,
  tone: SlidersHorizontalIcon,
  voice: MicVocalIcon,
};

const TONES = ["Plain and friendly", "Confident", "Formal", "Casual", "Technical"];
/** The last tone asked for, kept for this page. */
const [lastTone, setLastTone] = createSignal(TONES[0]!);

const failure = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^docs\/\w+: /,
    "",
  );

const coarse = "pointer-coarse:h-11 pointer-coarse:px-4";

export function RewriteToolbar(props: {
  top: number;
  onRun: (mode: RewriteMode) => void;
}) {
  const touch = touchKeyboard();
  const [, openSettings] = useDialog(rewriteSettingsDialog);
  const keepFocus = (event: Event) => event.preventDefault();
  const button = (mode: RewriteMode) => (
    <Button
      class={cn("shrink-0 gap-1.5", touch && "h-11 px-4 text-[14px]")}
      onClick={() => props.onRun(mode)}
      onPointerDown={keepFocus}
      size="xs"
      variant="ghost"
    >
      <Dynamic component={icon[mode]} class={cn(touch && "size-4!")} />
      {label[mode]}
    </Button>
  );
  return (
    <div
      aria-label="Rewrite selection"
      class={cn(
        "border-border bg-popover text-popover-foreground z-10 flex items-center gap-0.5 overflow-x-auto rounded-full border p-0.5 whitespace-nowrap shadow-lg shadow-black/30",
        touch
          ? "sticky bottom-4 mx-auto mt-4 w-fit max-w-full"
          : "absolute right-0 max-w-full",
      )}
      role="toolbar"
      style={touch ? undefined : { top: `${Math.max(0, props.top - 34)}px` }}
    >
      <For each={MODES}>{(mode) => button(mode)}</For>
      <Button
        aria-label="Rewrite settings"
        class={cn(touch && "size-11")}
        onClick={() => openSettings(true)}
        onPointerDown={keepFocus}
        size="icon-xs"
        variant="ghost"
      >
        <EllipsisIcon class={cn(touch && "size-4!")} />
      </Button>
    </div>
  );
}

function Pieces(props: { pieces: Piece[]; tone: "error" | "success" }) {
  return (
    <For each={props.pieces} keyed={false}>
      {(piece) => (
        <span
          class={cn(
            piece().changed &&
              (props.tone === "error"
                ? "bg-error/15 rounded-sm"
                : "bg-success/15 rounded-sm"),
          )}
        >
          {piece().text}
        </span>
      )}
    </For>
  );
}

type Result = { text: string; model: string };

export function RewriteDialog(props: {
  job: Job | null;
  onApprove: (text: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      open={props.job !== null}
    >
      <DialogContent class="max-h-[88dvh] gap-3 overflow-y-auto p-4 sm:max-w-3xl sm:p-5">
        <Show when={props.job} keyed>
          {(job) => (
            <RewriteRun
              job={job}
              onApprove={props.onApprove}
              onClose={props.onClose}
            />
          )}
        </Show>
      </DialogContent>
    </Dialog>
  );
}

function RewriteRun(props: {
  job: Job;
  onApprove: (text: string) => void;
  onClose: () => void;
}) {
  const [result, setResult] = createSignal<Result>();
  const [error, setError] = createSignal<string>();
  const [asked, setAsked] = createSignal(props.job.mode !== "tone");
  const [tone, setTone] = createSignal(lastTone());
  let run = new AbortController();
  const ask = () => {
    run.abort();
    run = new AbortController();
    const signal = run.signal;
    setAsked(true);
    setError(undefined);
    setResult(undefined);
    if (props.job.mode === "tone") setLastTone(tone());
    api
      .action(
        RewriteAction,
        {
          mode: props.job.mode,
          text: props.job.text,
          ...(props.job.mode === "tone" ? { tone: tone() } : {}),
        },
        { signal },
      )
      .then(setResult, (reason: unknown) => {
        if (!signal.aborted) setError(failure(reason));
      });
  };
  onSettled(() => {
    if (asked()) ask();
    return () => run.abort();
  });
  const lead = props.job.text.match(/^\s*/)?.[0] ?? "";
  const trail = props.job.text.match(/\s*$/)?.[0] ?? "";
  const original = props.job.text.trim();
  const diff = () => {
    const done = result();
    return done ? wordDiff(original, done.text) : undefined;
  };
  return (
    <>
      <DialogTitle class="text-[15px]">{label[props.job.mode]}</DialogTitle>
      <DialogDescription class="text-muted-foreground font-mono text-[11.5px]">
        <Show
          when={result()}
          fallback={
            props.job.mode === "voice"
              ? "The selected text goes to a model once, with your instructions and the project's voice file only."
              : "The selected text goes to a model once, with your instructions only."
          }
        >
          {(done) => `Rewritten by ${done().model}. Approve replaces the selection in your draft.`}
        </Show>
      </DialogDescription>
      <Show when={props.job.mode === "tone"}>
        <Form class="flex flex-wrap items-center gap-1.5">
          <For each={TONES}>
            {(name) => (
              <Button
                class={cn("pointer-coarse:h-11", tone() === name && "border-brand/60")}
                onClick={() => {
                  setTone(name);
                  ask();
                }}
                size="xs"
                variant="outline"
              >
                {name}
              </Button>
            )}
          </For>
          <Input
            aria-label="Target tone"
            class="h-7 min-w-40 flex-1 text-[12.5px] pointer-coarse:h-11"
            onValueChange={setTone}
            placeholder="Or describe the tone"
            value={tone()}
          />
          <Button class={coarse} onClick={ask} size="xs" type="submit">
            Rewrite
          </Button>
        </Form>
      </Show>
      <Switch>
        <Match when={!asked()}>{null}</Match>
        <Match when={error()}>
          <p
            class="text-error font-mono text-[12px] leading-relaxed break-words"
            role="alert"
          >
            {error()}
          </p>
        </Match>
        <Match when={result()}>
          {(done) => (
            <div class="grid min-w-0 gap-3 sm:grid-cols-2">
              <section class="min-w-0">
                <h3 class="text-muted-foreground mb-1 font-mono text-[11px]">
                  Original
                </h3>
                <p class="bg-muted/30 rounded-md p-2.5 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap">
                  <Show when={diff()} fallback={original}>
                    {(shown) => <Pieces pieces={shown().before} tone="error" />}
                  </Show>
                </p>
              </section>
              <section class="min-w-0">
                <h3 class="text-muted-foreground mb-1 font-mono text-[11px]">
                  Rewritten
                </h3>
                <p
                  class="bg-muted/30 rounded-md p-2.5 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap"
                  data-testid="rewrite-result"
                >
                  <Show when={diff()} fallback={done().text}>
                    {(shown) => (
                      <Pieces pieces={shown().after} tone="success" />
                    )}
                  </Show>
                </p>
              </section>
            </div>
          )}
        </Match>
        <Match when={true}>
          <p
            class="text-muted-foreground flex items-center gap-2 font-mono text-[12px]"
            role="status"
          >
            <Loader2Icon class="size-4 animate-spin" />
            {running[props.job.mode]}
          </p>
        </Match>
      </Switch>
      <div class="flex justify-end gap-2">
        <Show when={error()}>
          <Button class={coarse} onClick={ask} size="sm" variant="outline">
            Try again
          </Button>
        </Show>
        <Button
          class={coarse}
          onClick={props.onClose}
          size="sm"
          variant="outline"
        >
          Reject
        </Button>
        <Button
          class={coarse}
          disabled={!result()}
          onClick={() => props.onApprove(lead + result()!.text + trail)}
          size="sm"
        >
          <CheckIcon />
          Approve
        </Button>
      </div>
    </>
  );
}

export function RewriteSettingsDialog() {
  const [open, setOpen] = useDialog(rewriteSettingsDialog);
  return (
    <Dialog onOpenChange={setOpen} open={open()}>
      <DialogContent class="max-h-[88dvh] gap-3 overflow-y-auto p-4 sm:max-w-xl sm:p-5">
        <DialogTitle class="text-[15px]">Rewrite settings</DialogTitle>
        <DialogDescription class="text-muted-foreground font-mono text-[11.5px]">
          Kept once for this machine in ~/.ultimate/docs-rewrite.json; every
          project's Docs uses them.
        </DialogDescription>
        <SettingsForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm(props: { onDone: () => void }) {
  const settings = useAction(RewriteSettingsAction);
  return (
    <Show
      when={settings.data()}
      fallback={
        <p class="text-muted-foreground font-mono text-[11.5px]">
          {settings.error() ? failure(settings.error()) : "loading…"}
        </p>
      }
    >
      {(initial) => {
        const [model, setModel] = createSignal(initial().model);
        const [modes, setModes] = createSignal<Record<RewriteMode, string>>(
          Object.fromEntries(MODES.map((mode) => [mode, initial()[mode]])) as Record<RewriteMode, string>,
        );
        const [error, setError] = createSignal<string>();
        const set = (mode: RewriteMode, value: string) =>
          setModes((previous) => ({ ...previous, [mode]: value }));
        return (
          <Form class="flex flex-col gap-3">
            <label class="flex flex-col gap-1">
              <span class="text-muted-foreground font-mono text-[11px]">
                Model (provider/id[:thinking])
              </span>
              <Input
                aria-label="Rewrite model"
                class="pointer-coarse:h-11"
                onValueChange={setModel}
                value={model()}
              />
            </label>
            <p class="text-muted-foreground font-mono text-[11px] leading-relaxed">
              <Show
                when={initial().voiceFile}
                fallback={
                  <>
                    Fix to voice: this project names no voice file. Add
                    "docs": {"{"} "voiceFile": "path/to/voice.md" {"}"} to
                    .ultimate/settings.json.
                  </>
                }
              >
                {(path) => <>Fix to voice follows {path()} (this project's .ultimate/settings.json).</>}
              </Show>
            </p>
            <For each={MODES}>
              {(mode) => (
                <label class="flex flex-col gap-1">
                  <span class="text-muted-foreground flex items-baseline justify-between font-mono text-[11px]">
                    {label[mode]} instructions
                    <Button
                      class="text-muted-foreground hover:text-foreground h-auto p-0 font-mono text-[11px] font-normal"
                      disabled={modes()[mode] === DEFAULT_REWRITE[mode]}
                      onClick={() => set(mode, DEFAULT_REWRITE[mode])}
                      size={null}
                      variant={null}
                    >
                      Reset
                    </Button>
                  </span>
                  <Textarea
                    aria-label={`${label[mode]} instructions`}
                    class="min-h-32 text-[12.5px]"
                    onValueChange={(value) => set(mode, value)}
                    value={modes()[mode]}
                  />
                </label>
              )}
            </For>
            <Show when={error()}>
              <p class="text-error font-mono text-[11.5px]" role="alert">
                {error()}
              </p>
            </Show>
            <div class="flex justify-end gap-2">
              <Button
                class={coarse}
                onClick={props.onDone}
                size="sm"
                variant="outline"
              >
                Cancel
              </Button>
              <Button
                class={coarse}
                onClick={async () => {
                  setError(undefined);
                  try {
                    await api.action(RewriteSaveAction, {
                      model: model(),
                      ...modes(),
                    } satisfies RewriteSettings);
                    props.onDone();
                  } catch (reason) {
                    setError(failure(reason));
                  }
                }}
                size="sm"
                type="submit"
              >
                Save
              </Button>
            </div>
          </Form>
        );
      }}
    </Show>
  );
}
