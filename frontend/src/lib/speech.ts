// Microphone capture, plus Web Speech API fallbacks.
//
// Primary path: record audio with MediaRecorder and send it to Bodhan
// indic-transcribe, which handles Kannada, Telugu, Hindi and code-mixed
// speech properly.
//
// Fallback path: the browser SpeechRecognition engine. It is weaker on
// code-mixed Indian speech, so it is used only when the server says STT is
// unavailable, or when a recording fails. The UI always says which one ran:
// a transcript the citizen cannot trust is worse than no transcript.

import type { Language } from '../types'

export const BCP47: Record<Language, string> = {
  kn: 'kn-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  en: 'en-IN',
}

export interface RecordingHandle {
  stop: () => Promise<Blob>
  cancel: () => void
  stream: MediaStream
  mimeType: string
}

function pickMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type
  }
  return ''
}

export function micSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && typeof OfflineAudioContext !== 'undefined'
}

export async function startRecording(): Promise<RecordingHandle> {
  if (!micSupported()) throw new Error('This browser cannot record audio.')

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  })
  const mimeType = pickMimeType()
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const chunks: BlobPart[] = []
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }
  recorder.start(250)

  const release = () => stream.getTracks().forEach((track) => track.stop())

  return {
    stream,
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          release()
          resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }))
        }
        if (recorder.state !== 'inactive') recorder.stop()
        else {
          release()
          resolve(new Blob(chunks, { type: 'audio/webm' }))
        }
      }),
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    },
  }
}

// Bodhan accepts PCM WAV, while Chromium normally records Opus in WebM.
export async function toSpeechWav(recording: Blob): Promise<Blob> {
  const sampleRate = 16_000
  const decoder = new OfflineAudioContext(1, 1, sampleRate)
  let audio: AudioBuffer
  try {
    audio = await decoder.decodeAudioData(await recording.arrayBuffer())
  } catch {
    throw new Error('This browser could not read the recording.')
  }
  if (audio.duration > 30) {
    throw new Error('The speech service accepts up to 30 seconds. Try a shorter recording.')
  }

  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index))
  const dataBytes = audio.length * 2
  const wav = new DataView(new ArrayBuffer(44 + dataBytes))
  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < tag.length; i++) wav.setUint8(offset + i, tag.charCodeAt(i))
  }
  writeTag(0, 'RIFF')
  wav.setUint32(4, 36 + dataBytes, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true) // Linear PCM
  wav.setUint16(22, 1, true) // Mono
  wav.setUint32(24, sampleRate, true)
  wav.setUint32(28, sampleRate * 2, true)
  wav.setUint16(32, 2, true)
  wav.setUint16(34, 16, true)
  writeTag(36, 'data')
  wav.setUint32(40, dataBytes, true)

  for (let i = 0; i < audio.length; i++) {
    const average = channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length
    const sample = Math.max(-1, Math.min(1, average))
    wav.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true)
  }
  return new Blob([wav.buffer], { type: 'audio/wav' })
}
/** Live input level, 0 to 1, for the waveform ring while recording. */
export function createLevelMeter(stream: MediaStream): { level: () => number; close: () => void } {
  const AudioCtor: typeof AudioContext | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtor) return { level: () => 0, close: () => {} }

  const context = new AudioCtor()
  const source = context.createMediaStreamSource(stream)
  const analyser = context.createAnalyser()
  analyser.fftSize = 512
  source.connect(analyser)
  const buffer = new Uint8Array(analyser.frequencyBinCount)

  return {
    level: () => {
      analyser.getByteTimeDomainData(buffer)
      let peak = 0
      for (const sample of buffer) peak = Math.max(peak, Math.abs(sample - 128) / 128)
      return Math.min(1, peak * 1.8)
    },
    close: () => void context.close().catch(() => {}),
  }
}

// ---------------------------------------------------------------------
// Web Speech API: recognition fallback
// ---------------------------------------------------------------------
type SpeechRecognitionCtor = new () => {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
}

function recognitionCtor(): SpeechRecognitionCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export function webSpeechSupported(): boolean {
  return !!recognitionCtor()
}

export interface WebSpeechHandle {
  stop: () => void
}

/** Start browser recognition. Calls onFinal with the recognised text. */
export function startWebSpeech(
  language: Language,
  handlers: {
    onInterim?: (text: string) => void
    onFinal: (text: string) => void
    onError: (message: string) => void
  },
): WebSpeechHandle {
  const Ctor = recognitionCtor()
  if (!Ctor) {
    handlers.onError('This browser has no speech recognition. Please type your complaint instead.')
    return { stop: () => {} }
  }

  const recognition = new Ctor()
  recognition.lang = BCP47[language]
  recognition.continuous = true
  recognition.interimResults = true
  recognition.maxAlternatives = 1

  let transcript = ''
  recognition.onresult = (event) => {
    let interim = ''
    for (let i = 0; i < event.results.length; i += 1) {
      const alternative = event.results[i]?.[0]
      if (alternative) interim += `${alternative.transcript} `
    }
    transcript = interim.trim()
    handlers.onInterim?.(transcript)
  }
  recognition.onerror = (event) => {
    if (event.error === 'no-speech') handlers.onError('I did not hear anything. Please try again.')
    else if (event.error === 'not-allowed') handlers.onError('Microphone permission was denied.')
    else handlers.onError(`Browser speech recognition failed: ${event.error}`)
  }
  recognition.onend = () => {
    if (transcript) handlers.onFinal(transcript)
  }

  try {
    recognition.start()
  } catch {
    handlers.onError('Could not start browser speech recognition.')
  }

  return { stop: () => recognition.stop() }
}

// ---------------------------------------------------------------------
// Web Speech API: synthesis fallback
// ---------------------------------------------------------------------
export function browserSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/** Speak text with the browser voice. Returns false when nothing could speak. */
export function speakWithBrowser(text: string, language: Language): boolean {
  if (!browserSpeechSupported()) return false
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = BCP47[language]
  utterance.rate = 0.98

  // Prefer a voice that actually matches the language; the default voice would
  // read Kannada text with English phonetics.
  const voices = window.speechSynthesis.getVoices()
  const match =
    voices.find((voice) => voice.lang === BCP47[language]) ??
    voices.find((voice) => voice.lang?.startsWith(language)) ??
    voices.find((voice) => voice.lang?.endsWith('-IN'))
  if (match) utterance.voice = match

  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
  return true
}

/** Play base64 audio returned by the server TTS endpoint. */
export async function playBase64Audio(base64: string, contentType: string): Promise<void> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType || 'audio/mpeg' }))
  const audio = new Audio(url)
  try {
    await audio.play()
  } finally {
    audio.onended = () => URL.revokeObjectURL(url)
  }
}

/** One-shot device location. Never guessed: a refusal stays a refusal. */
export function getDeviceLocation(timeoutMs = 10000): Promise<{ latitude: number; longitude: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This browser cannot share a location.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? 'Location permission denied. You can still describe the place in words.'
              : 'Could not get a location fix. You can still describe the place in words.',
          ),
        ),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 },
    )
  })
}
