/** @jsxImportSource @solidjs/web */
import {
  CheckIcon,
  EllipsisIcon,
  Loader2Icon,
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
import { api, cn, touchKeyboard, useAction, useDialog } from "@/sdk/solid";
import { wordDiff } from "./diff.ts";
import type { Piece } from "./diff.ts";
import { RewriteAction, RewriteSaveAction, RewriteSettingsAction } from "./refs.ts";
import { DEFAULT_REWRITE } from "./rewrite-defaults.ts";
import type { RewriteMode } from "./rewrite-defaults.ts";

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
};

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
      class={cn("gap-1.5", touch && "h-11 px-4 text-[14px]")}
      onClick={() => props.onRun(mode)}
      onPointerDown={keepFocus}
      size="xs"
      variant="ghost"
    >
      {mode === "paraphrase" ? (
        <WandSparklesIcon class={cn(touch && "size-4!")} />
      ) : (
        <SpellCheckIcon class={cn(touch && "size-4!")} />
      )}
      {label[mode]}
    </Button>
  );
  return (
    <div
      aria-label="Rewrite selection"
      class={cn(
        "border-border bg-popover text-popover-foreground z-10 flex items-center gap-0.5 rounded-full border p-0.5 shadow-lg shadow-black/30",
        touch
          ? "sticky bottom-4 mx-auto mt-4 w-fit max-w-full"
          : "absolute right-0",
      )}
      role="toolbar"
      style={touch ? undefined : { top: `${Math.max(0, props.top - 34)}px` }}
    >
      {button("paraphrase")}
      {button("grammar")}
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
  const run = new AbortController();
  const ask = () => {
    setError(undefined);
    setResult(undefined);
    api
      .action(
        RewriteAction,
        { mode: props.job.mode, text: props.job.text },
        { signal: run.signal },
      )
      .then(setResult, (reason: unknown) => {
        if (!run.signal.aborted) setError(failure(reason));
      });
  };
  onSettled(() => {
    ask();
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
          fallback="The selected text goes to a model once, with your instructions only."
        >
          {(done) => `Rewritten by ${done().model}. Approve replaces the selection in your draft.`}
        </Show>
      </DialogDescription>
      <Switch>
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
            {props.job.mode === "paraphrase" ? "Paraphrasing…" : "Fixing grammar…"}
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
        const [paraphrase, setParaphrase] = createSignal(initial().paraphrase);
        const [grammar, setGrammar] = createSignal(initial().grammar);
        const [error, setError] = createSignal<string>();
        const field = (
          name: string,
          value: () => string,
          set: (value: string) => void,
          fallback: string,
        ) => (
          <label class="flex flex-col gap-1">
            <span class="text-muted-foreground flex items-baseline justify-between font-mono text-[11px]">
              {name}
              <Button
                class="text-muted-foreground hover:text-foreground h-auto p-0 font-mono text-[11px] font-normal"
                disabled={value() === fallback}
                onClick={() => set(fallback)}
                size={null}
                variant={null}
              >
                Reset
              </Button>
            </span>
            <Textarea
              aria-label={name}
              class="min-h-32 text-[12.5px]"
              onValueChange={set}
              value={value()}
            />
          </label>
        );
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
            {field(
              "Paraphrase instructions",
              paraphrase,
              setParaphrase,
              DEFAULT_REWRITE.paraphrase,
            )}
            {field(
              "Fix grammar instructions",
              grammar,
              setGrammar,
              DEFAULT_REWRITE.grammar,
            )}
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
                      paraphrase: paraphrase(),
                      grammar: grammar(),
                    });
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
