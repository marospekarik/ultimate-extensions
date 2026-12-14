/** @jsxImportSource @solidjs/web */
import { MapIcon, RefreshCwIcon } from "@lucide/solid";
import { createMemo, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { Button } from "@/components/ui/button.solid.tsx";
import {
  api,
  Conversation,
  defineWebExtension,
  Dock,
  errorMessage,
  fillComposer,
  focusComposer,
  formatAgo,
  Header,
  notify,
  ROOT,
  showSurface,
  StatusLine,
  switchConversation,
  useAction,
  useConversationId,
  useExtensionUiState,
  useNow,
  useViewport,
} from "@/sdk/solid";
import { AskAction, BuiltAction, FileAction, MapAction, RebuildAction } from "./refs.ts";

const SURFACE = "atlas";
const MAP_PROMPT =
  "Map this project with the atlas skill: write .atlas/model.json and build it. Reply in three lines.";

type FrameCall = { atlas: number; op: string; args?: Record<string, unknown> };

function Frame(props: { page: string }) {
  const [store, setStore] = useExtensionUiState("store", {} as Record<string, string>);
  const shown = useConversationId();
  const viewport = useViewport();
  let frame: HTMLIFrameElement | undefined;

  const srcdoc = createMemo(() => {
    const seed = { ...untrack(store) };
    seed["atlas:theme"] ??= document.documentElement.classList.contains("dark") ? "dark" : "light";
    return props.page.replace(/\/\*__STORE__\*\/\{\}(?![\s\S]*\/\*__STORE__\*\/)/, () => JSON.stringify(seed).replace(/</g, "\\u003c"));
  });

  const answer = (id: number, reply: { result?: unknown; error?: string }) =>
    frame?.contentWindow?.postMessage({ atlas: id, ...reply }, "*");

  const handle = async (call: FrameCall) => {
    const args = call.args ?? {};
    switch (call.op) {
      case "store": {
        const key = String(args.key);
        setStore((previous) => {
          const next = { ...previous };
          if (typeof args.value === "string") next[key] = args.value;
          else delete next[key];
          return next;
        });
        return undefined;
      }
      case "file":
        return api.action(FileAction, { name: args.name === "diffs" ? "diffs" : "source" });
      case "ask":
        return api.action(AskAction, { messages: args.messages });
      case "chat": {
        const id = shown() ?? ROOT;
        fillComposer(id, String(args.text));
        if (viewport() !== "desktop") showSurface("agent");
        focusComposer();
        return undefined;
      }
      default:
        throw new Error(`Unknown Atlas frame call ${call.op}`);
    }
  };

  onSettled(() => {
    const listen = (event: MessageEvent) => {
      const call = event.data as FrameCall | null;
      if (!frame?.contentWindow || event.source !== frame.contentWindow || typeof call?.atlas !== "number") return;
      handle(call).then(
        (result) => call.atlas && answer(call.atlas, { result }),
        (error: unknown) => {
          if (call.atlas) answer(call.atlas, { error: errorMessage(error) });
          else notify({ level: "error", message: `Atlas: ${errorMessage(error)}` });
        },
      );
    };
    addEventListener("message", listen);
    return () => removeEventListener("message", listen);
  });

  return (
    <iframe
      class="min-h-0 min-w-0 flex-1 border-0 bg-background"
      ref={(el) => (frame = el)}
      sandbox="allow-scripts allow-forms"
      srcdoc={srcdoc()}
      title="Code map"
    />
  );
}

async function startMapping(phone: boolean) {
  await api.submit(MAP_PROMPT, "followUp", ROOT);
  switchConversation(ROOT);
  if (phone) showSurface("agent");
}

const HIDE_TAB = `[data-surface="${SURFACE}"]:not([aria-current="page"]) { display: none !important }`;

function HideUntilBuilt() {
  const built = useAction(BuiltAction, null, { conversation: ROOT, every: 5000 });
  return <Show when={built.data() !== true}><style>{HIDE_TAB}</style></Show>;
}

function Empty(props: { model: boolean; onRebuild: () => Promise<unknown> }) {
  const viewport = useViewport();
  const start = () => startMapping(viewport() !== "desktop");
  return (
    <div class="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <MapIcon class="size-6 text-muted-foreground" />
      <p class="max-w-sm text-[13px] text-muted-foreground">
        {props.model
          ? "This project has a map model but no built map yet."
          : "This project has no code map yet. @ultimate writes one with the atlas skill; it stays in .atlas/, outside git."}
      </p>
      <Show
        when={props.model}
        fallback={<Button onClick={start}>Map this project</Button>}
      >
        <Button onClick={props.onRebuild}>Build the map</Button>
      </Show>
    </div>
  );
}

function Atlas() {
  const map = useAction(MapAction, null, { conversation: ROOT, focus: true });
  const viewport = useViewport();
  const now = useNow(60_000);
  const ok = () => {
    const data = map.data();
    return data?.status === "ok" ? data : undefined;
  };
  const none = () => {
    const data = map.data();
    return data?.status === "none" ? data : undefined;
  };
  const page = createMemo(() => ok()?.page);
  const rebuild = async () => {
    const { summary } = await api.action(RebuildAction, null);
    notify({ level: "info", message: `Atlas: ${summary}` });
    await map.refetch();
  };
  return (
    <>
      <Header>
        <span class="flex min-w-0 items-center gap-2 text-[13px] font-medium">
          <MapIcon class="size-4 shrink-0 text-muted-foreground" />
          <span class="truncate">{ok()?.name ?? "Atlas"}</span>
          <Show when={ok()}>
            {(current) => (
              <span class="truncate font-mono text-[11.5px] font-normal text-muted-foreground">
                built {formatAgo(current().builtAt, now(), { ago: true })}
                <Show when={current().newCommits}>
                  {(count) => ` · ${count()} new commit${count() === 1 ? "" : "s"}`}
                </Show>
              </span>
            )}
          </Show>
        </span>
        <Show when={ok()}>
          <Button
            aria-label="Rebuild the map"
            class="ml-auto gap-1.5 pointer-coarse:h-9"
            onClick={rebuild}
            size="xs"
            title="Rebuild the map from .atlas/model.json"
            variant="ghost"
          >
            <RefreshCwIcon class="size-3.5" />
            <span class="max-md:hidden">Rebuild</span>
          </Button>
        </Show>
      </Header>
      <div class="flex min-h-0 flex-1">
        <Switch>
          <Match when={page()}>{(current) => <Frame page={current()} />}</Match>
          <Match when={none()}>
            {(current) => <Empty model={current().model} onRebuild={rebuild} />}
          </Match>
          <Match when={map.error()}>
            <p class="flex-1 px-4 py-10 text-center font-mono text-[11.5px] text-muted-foreground/70">
              {map.error()?.message}
            </p>
          </Match>
          <Match when={true}>
            <p class="flex-1 px-4 py-10 text-center font-mono text-[11.5px] text-muted-foreground/70">
              Loading the map…
            </p>
          </Match>
        </Switch>
        <Show when={viewport() === "desktop"}>
          <Dock>
            <Conversation variant="dock" />
          </Dock>
        </Show>
      </div>
      <StatusLine />
    </>
  );
}

export default defineWebExtension({
  slots: { overlay: [HideUntilBuilt] },
  surfaces: [
    {
      id: SURFACE,
      title: "Atlas",
      icon: MapIcon,
      description: "The project's code map: open boxes in place, ask about any of them",
      order: 60,
      component: Atlas,
    },
  ],
  commands: [
    {
      id: "atlas.build",
      title: "Build the Atlas code map",
      run: () => startMapping(true),
    },
    { id: "atlas.open", title: "Open the Atlas code map", run: (context) => context.showSurface(SURFACE) },
  ],
});
