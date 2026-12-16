/** @jsxImportSource @solidjs/web */
import { AudioLines, Ear, LoaderCircle, Square } from '@lucide/solid'
import { createEffect, createSignal, onCleanup, onSettled, Show } from 'solid-js'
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
} from '@/sdk/solid'
import { openAudio } from './audio.ts'
import type { Audio } from './audio.ts'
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

let autoStart = new URL(location.href).searchParams.get('talk') === '1'

type Entry = ReturnType<ReturnType<typeof useConversation>>['entries'][number]
const finalAnswer = (entry: Entry) => {
  const message = entry.model?.[0]
  if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  const parts = message.content as { type: string; text?: string }[]
  if (parts.some((part) => part.type === 'toolCall')) return undefined
  return parts.map((part) => part.text ?? '').join('').trim() || undefined
}

function Talk() {

  const conversation = useConversation()
  const shown = useConversationId()
  const [phase, setPhase] = createSignal<Phase>()
  const [halfDuplex, setHalfDuplex] = createSignal(localStorage.getItem('talk.halfDuplex') === '1')
  let session: ReturnType<typeof startLive> | undefined
  let audio: Audio | undefined
  let lock: WakeLockSentinel | undefined
  let asked: { id: number; after: number } | undefined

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
        phase: (next) => (next === 'ended' ? stop() : setPhase(next)),
        fail,
      })
    } catch (error) {
      fail(errorMessage(error))
    }
  }
  const getEntries = () => conversation().entries

  onSettled(() => {
    if (!autoStart) return
    autoStart = false
    const url = new URL(location.href)
    url.searchParams.delete('talk')
    history.replaceState(history.state, '', url)
    void start()
  })

  createEffect(
    () => [conversation().busy, conversation().entries, conversation().id] as const,
    ([busy, entries, id]) => {
      if (!asked || busy || id !== asked.id) return
      const mark = asked.after
      const answer = entries
        .filter((entry) => entry.id > mark)
        .map((entry) => ({ entry, text: finalAnswer(entry) }))
        .filter((item) => item.text)
        .at(-1)
      if (!answer) return
      asked = undefined
      session?.answered(answer.text!)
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
