/** @jsxImportSource @solidjs/web */
import { AudioLines, Ear, LoaderCircle, Square } from '@lucide/solid'
import { createEffect, createSignal, onCleanup, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  defineWebExtension,
  errorMessage,
  notify,
  ROOT,
  useConversation,
  useConversationId,
  useConversationSummary,
  useSystem,
} from '@/sdk/solid'
import { openAudio } from './audio.ts'
import type { Audio } from './audio.ts'
import { pickAnswer } from './answer.ts'
import { buildContext } from './context.ts'
import { startLive } from './live.ts'
import type { Phase, Socket } from './live.ts'
import { SummaryAction, TokenAction } from './refs.ts'

const LABEL: Record<Phase, string> = {
  connecting: 'Connecting…',
  listening: 'Listening',
  sent: 'Sent to Ultimate',
  speaking: 'Speaking',
  ended: 'Ended',
}
const toolbarButton =
  'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 font-mono text-[0.7188rem] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'


function Talk() {

  const conversation = useConversation()
  const shown = useConversationId()
  const system = useSystem()
  const summary = useConversationSummary(() => conversation().id)
  const [phase, setPhase] = createSignal<Phase>()
  const [halfDuplex, setHalfDuplex] = createSignal(localStorage.getItem('talk.halfDuplex') === '1')
  let session: ReturnType<typeof startLive> | undefined
  let audio: Audio | undefined
  let lock: WakeLockSentinel | undefined
  let asked: { id: number; after: number; ran?: boolean } | undefined

  const stop = () => {
    session?.end()
    audio?.stop()
    void lock?.release()
    session = audio = lock = asked = undefined
    setPhase(undefined)
  }
  onCleanup(stop)

  const fail = (message: string) => {
    notify({ level: 'error', message })
    stop()
  }

  async function start() {
    setPhase('connecting')
    try {
      const { token: value, setup } = await api.action(TokenAction, null, { conversationId: ROOT })
      audio = await openAudio(
        (pcm) => session?.audio(pcm),
        () => halfDuplex(),
      )
      lock = await navigator.wakeLock?.request('screen').catch(() => undefined)
      // A browser WebSocket's handlers take DOM events; Socket types the subset used.
      session = startLive((url) => new WebSocket(url) as unknown as Socket, value, setup, {
        play: (pcm) => audio?.play(pcm),
        flush: () => audio?.flush(),
        ask(request) {
          const id = shown() ?? ROOT
          const entries = getEntries()
          asked = { id, after: entries.at(-1)?.id ?? 0 }
          void api.submit(request, 'followUp', id).catch((error) => fail(errorMessage(error)))
        },
        async status() {
          const { digest, digestCount, jots, projects, ...status } = await api.action(SummaryAction, null, { conversationId: ROOT })
          return status
        },
        context: () => {
          const { id, entries } = conversation()
          return buildContext({
            project: system()?.project.name,
            conversation: id === undefined ? undefined : { id, title: summary()?.title ?? summary()?.label },
            entries,
          })
        },
        phase: (next) => (next === 'ended' ? stop() : setPhase(next)),
        fail,
      })
    } catch (error) {
      fail(errorMessage(error))
    }
  }
  const getEntries = () => conversation().entries

  createEffect(
    () => [conversation().busy, conversation().entries, conversation().id] as const,
    ([busy, entries, id]) => {
      if (!asked || id !== asked.id) return
      if (busy) {
        asked.ran = true
        return
      }
      const mark = asked.after
      // The run ended once it was seen busy, or once an assistant entry follows the request.
      const ended = asked.ran || entries.some((entry) => entry.id > mark && entry.kind === 'pi.assistant')
      const answer = pickAnswer(entries, mark, ended)
      if (!answer) return
      asked = undefined
      session?.answered(answer)
    },
  )

  return (
    <>
      <div class="flex items-center gap-1">
        <Show
          when={phase()}
          fallback={
            <Button
              variant="ghost"
              aria-label="Talk"
              class={toolbarButton}
              onClick={() => void start()}
            >
              <AudioLines class="size-3.5" />
              <span class="@max-md:hidden">Talk</span>
            </Button>
          }
        >
          {(current) => (
            <>
              <Button
                variant="ghost"
                aria-label="End Talk"
                class={cn(toolbarButton, 'text-foreground')}
                onClick={stop}
              >
                <Show when={current() === 'connecting'} fallback={<Square class="size-3 fill-current" />}>
                  <LoaderCircle class="size-3.5 animate-spin" />
                </Show>
                <span>{LABEL[current()]}</span>
              </Button>
              <Button
                variant="ghost"
                aria-label="Mute microphone while Gemini speaks"
                aria-pressed={String(halfDuplex()) as "true" | "false"}
                class={cn(toolbarButton, 'px-1.5', halfDuplex() && 'bg-accent text-foreground')}
                onClick={() => {
                  setHalfDuplex(!halfDuplex())
                  localStorage.setItem('talk.halfDuplex', halfDuplex() ? '1' : '0')
                }}
              >
                <Ear class="size-3.5" />
              </Button>
            </>
          )}
        </Show>
      </div>
    </>
  )
}

export default defineWebExtension({ slots: { 'composer.toolbar': Talk } })
