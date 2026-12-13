const WORKLET = `
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.pos = 0; this.step = sampleRate / 16000 }
  process(inputs) {
    const channel = inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.pos += 1
      if (this.pos >= this.step) {
        this.pos -= this.step
        this.buf.push(Math.max(-1, Math.min(1, channel[i])) * 32767)
        if (this.buf.length === 640) { this.port.postMessage(Int16Array.from(this.buf).buffer); this.buf = [] }
      }
    }
    return true
  }
}
registerProcessor('pcm', Pcm)`

export type Audio = {
  play(pcm: ArrayBuffer): void
  flush(): void
  /** While true the microphone is not uploaded (half duplex). */
  speaking(): boolean
  stop(): void
}

/** Opens the microphone (echo cancelled) and the speaker. `chunk` gets PCM16 16 kHz, 40 ms each. */
export async function openAudio(chunk: (pcm: ArrayBuffer) => void, muted: () => boolean): Promise<Audio> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  const context = new AudioContext()
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
  await context.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  const node = new AudioWorkletNode(context, 'pcm')
  context.createMediaStreamSource(stream).connect(node)
  const sources = new Set<AudioBufferSourceNode>()
  let at = 0
  const audio: Audio = {
    play(pcm) {
      const samples = new Int16Array(pcm)
      const buffer = context.createBuffer(1, samples.length, 24000)
      buffer.copyToChannel(Float32Array.from(samples, (s) => s / 32768), 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      at = Math.max(at, context.currentTime + 0.05)
      source.start(at)
      at += buffer.duration
      sources.add(source)
      source.onended = () => sources.delete(source)
    },
    flush() {
      for (const source of sources) source.stop()
      sources.clear()
      at = 0
    },
    speaking: () => sources.size > 0,
    stop() {
      audio.flush()
      stream.getTracks().forEach((track) => track.stop())
      void context.close()
    },
  }
  node.port.onmessage = (event) => {
    if (!(muted() && audio.speaking())) chunk(event.data as ArrayBuffer)
  }
  return audio
}
