import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../lib/api'
import { asciiMeter } from '../lib/ascii'
import {
  browserSpeechSupported,
  createLevelMeter,
  getDeviceLocation,
  micSupported,
  playBase64Audio,
  speakWithBrowser,
  startRecording,
  startWebSpeech,
  webSpeechSupported,
  type RecordingHandle,
} from '../lib/speech'
import {
  CATEGORY_ICON,
  CATEGORY_LABEL,
  DEPARTMENT_LABEL,
  LANGUAGE_LABEL,
  STATUS_LABEL,
  STATUS_ORDER,
  type Capabilities,
  type Complaint,
  type Language,
  type ThinkingStep,
  type VoiceChatResponse,
} from '../types'
import MapView from './MapView'

/** The five states of the voice intake flow. */
type FlowState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'result'

const FLOW_LABEL: Record<FlowState, string> = {
  idle: 'Ready',
  listening: 'Listening',
  transcribing: 'Transcribing',
  thinking: 'Understanding',
  result: 'Done',
}

const SAMPLES: Array<{ language: Language; text: string }> = [
  {
    language: 'kn',
    text: 'ನಮ್ಮ area ನಲ್ಲಿ garbage ತುಂಬಾ ಇದೆ, Koramangala 5th Block water tank ಹತ್ತಿರ, please complaint register ಮಾಡಿ',
  },
  {
    language: 'te',
    text: 'Anna, Indiranagar BDA Complex daggara road meeda pedda pothole undi, water fill ayyindi',
  },
  {
    language: 'hi',
    text: 'Bhaiya, HSR Layout Sector 2 ke 17th Main road par street light teen din se band hai',
  },
  { language: 'en', text: 'There is a huge pothole near the Indiranagar BDA Complex and it is full of water' },
]

interface Props {
  capabilities: Capabilities | null
}

export default function CitizenVoiceApp({ capabilities }: Props) {
  const [flow, setFlow] = useState<FlowState>('idle')
  const [language, setLanguage] = useState<Language>('kn')
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [sttProvider, setSttProvider] = useState<'bodhan-indic-transcribe' | 'client-web-speech' | null>(null)
  const [response, setResponse] = useState<VoiceChatResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [level, setLevel] = useState(0)
  const [location, setLocation] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(null)
  const [locationState, setLocationState] = useState<'idle' | 'asking' | 'granted' | 'refused'>('idle')
  const [speaking, setSpeaking] = useState(false)

  const recordingRef = useRef<RecordingHandle | null>(null)
  const meterRef = useRef<{ level: () => number; close: () => void } | null>(null)
  const webSpeechRef = useRef<{ stop: () => void } | null>(null)
  const frameRef = useRef<number | null>(null)

  const sttLive = capabilities?.stt.enabled ?? false

  const stopMeter = useCallback(() => {
    if (frameRef.current != null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    meterRef.current?.close()
    meterRef.current = null
    setLevel(0)
  }, [])

  useEffect(
    () => () => {
      recordingRef.current?.cancel()
      webSpeechRef.current?.stop()
      stopMeter()
    },
    [stopMeter],
  )

  const shareLocation = useCallback(async () => {
    setLocationState('asking')
    try {
      setLocation(await getDeviceLocation())
      setLocationState('granted')
      setError(null)
    } catch (locationError) {
      setLocationState('refused')
      setNotice(locationError instanceof Error ? locationError.message : 'Location is unavailable.')
    }
  }, [])

  const sendTranscript = useCallback(
    async (
      text: string,
      provider: 'bodhan-indic-transcribe' | 'client-web-speech' | null,
      // Explicit override: a sample button sets the language and sends in the
      // same click, and the state update has not applied yet at that point.
      languageOverride?: Language,
    ) => {
      const cleaned = text.trim()
      if (!cleaned) {
        setError('I did not catch anything. Please speak again or type your complaint.')
        setFlow('idle')
        return
      }
      setTranscript(cleaned)
      setSttProvider(provider)
      setFlow('thinking')
      setError(null)
      try {
        const result = await api.chat({
          transcript: cleaned,
          language: languageOverride ?? language,
          latitude: location?.latitude ?? null,
          longitude: location?.longitude ?? null,
          location_source: location ? 'device_gps' : undefined,
        })
        setResponse(result)
        setFlow('result')
        if (result.notice) setNotice(result.notice)
      } catch (chatError) {
        setError(chatError instanceof ApiError ? chatError.message : 'Something went wrong.')
        setFlow('idle')
      }
    },
    [language, location],
  )

  const beginListening = useCallback(async () => {
    setError(null)
    setNotice(null)
    setResponse(null)
    setTranscript('')
    setInterim('')

    // Browser recognition only when the server has no STT key: Bodhan handles
    // code-mixed Indian speech far better than the browser engine does.
    if (!sttLive || !micSupported()) {
      if (!webSpeechSupported()) {
        setError('Speech input is unavailable here. Please type your complaint below.')
        return
      }
      setFlow('listening')
      setNotice(
        sttLive
          ? 'This browser cannot record audio, so the browser speech engine is being used.'
          : 'Bodhan speech to text is not configured on the server, so the browser speech engine is being used. It is weaker on code-mixed speech.',
      )
      webSpeechRef.current = startWebSpeech(language, {
        onInterim: setInterim,
        onFinal: (text) => {
          setInterim('')
          void sendTranscript(text, 'client-web-speech')
        },
        onError: (message) => {
          setError(message)
          setFlow('idle')
        },
      })
      return
    }

    try {
      const handle = await startRecording()
      recordingRef.current = handle
      meterRef.current = createLevelMeter(handle.stream)
      const tick = () => {
        setLevel(meterRef.current?.level() ?? 0)
        frameRef.current = requestAnimationFrame(tick)
      }
      frameRef.current = requestAnimationFrame(tick)
      setFlow('listening')
    } catch {
      setError('Microphone permission was denied. You can type your complaint instead.')
      setFlow('idle')
    }
  }, [language, sendTranscript, sttLive])

  const stopListening = useCallback(async () => {
    if (webSpeechRef.current) {
      webSpeechRef.current.stop()
      webSpeechRef.current = null
      return
    }
    const handle = recordingRef.current
    if (!handle) return
    recordingRef.current = null
    stopMeter()
    setFlow('transcribing')
    try {
      const audio = await handle.stop()
      if (audio.size < 1200) {
        setError('That recording was too short. Hold the button while you speak.')
        setFlow('idle')
        return
      }
      const result = await api.transcribe(audio, language)
      await sendTranscript(result.transcript, result.provider)
    } catch (transcribeError) {
      const message = transcribeError instanceof ApiError ? transcribeError.message : 'Transcription failed.'
      setError(`${message} You can type your complaint instead.`)
      setFlow('idle')
    }
  }, [language, sendTranscript, stopMeter])

  const speakReply = useCallback(
    async (text: string, replyLanguage: Language) => {
      setSpeaking(true)
      try {
        if (capabilities?.tts.enabled) {
          const audio = await api.speak(text, replyLanguage)
          await playBase64Audio(audio.audio_base64, audio.content_type)
          return
        }
        if (!speakWithBrowser(text, replyLanguage)) {
          setNotice('This browser has no voice available to speak the reply.')
        } else {
          setNotice('Spoken with the browser voice: server text to speech is not available.')
        }
      } catch (speakError) {
        // Server TTS refused, so fall back rather than leaving the citizen in silence.
        if (!speakWithBrowser(text, replyLanguage)) {
          setNotice(speakError instanceof ApiError ? speakError.message : 'Could not speak the reply.')
        } else {
          setNotice(
            speakError instanceof ApiError
              ? `${speakError.message} Spoken with the browser voice instead.`
              : 'Spoken with the browser voice instead.',
          )
        }
      } finally {
        setSpeaking(false)
      }
    },
    [capabilities],
  )

  const reset = () => {
    setFlow('idle')
    setResponse(null)
    setTranscript('')
    setInterim('')
    setError(null)
    setNotice(null)
    setSttProvider(null)
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
      <section className="space-y-4">
        <FlowStrip flow={flow} />

        <div className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-mono text-sm font-bold uppercase tracking-[0.18em] text-slate-100">report a civic problem</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Speak naturally. Mixing English with Kannada, Telugu or Hindi is fine.
              </p>
            </div>
            <div className="flex gap-1 border border-white/10 bg-ink-980/60 p-1">
              {(Object.keys(LANGUAGE_LABEL) as Language[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLanguage(code)}
                  disabled={flow === 'listening' || flow === 'transcribing'}
                  className={`px-2.5 py-1 text-xs font-semibold transition disabled:opacity-40 ${
                    language === code ? 'bg-rain-500 text-white' : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  {LANGUAGE_LABEL[code]}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 flex flex-col items-center gap-3">
            <MicButton
              flow={flow}
              level={level}
              onStart={beginListening}
              onStop={stopListening}
              disabled={flow === 'transcribing' || flow === 'thinking'}
            />
            <p className="text-center text-xs text-slate-400">
              {flow === 'listening'
                ? 'Listening. Press again when you are done.'
                : flow === 'transcribing'
                  ? `Transcribing with Bodhan ${capabilities?.stt.model ?? 'indic-transcribe'}...`
                  : flow === 'thinking'
                    ? 'Working out the category and checking for duplicate reports...'
                    : flow === 'result'
                      ? 'Press the microphone to report something else.'
                      : 'Press the microphone and describe the problem.'}
            </p>
            {interim && <p className="text-center text-sm text-slate-300">{interim}</p>}
          </div>

          <LocationRow
            state={locationState}
            location={location}
            onShare={shareLocation}
            onClear={() => {
              setLocation(null)
              setLocationState('idle')
            }}
          />

          <TypedFallback
            disabled={flow === 'listening' || flow === 'transcribing' || flow === 'thinking'}
            onSubmit={(text) => void sendTranscript(text, null)}
          />

          <div className="mt-4 border-t border-white/10 pt-3">
            <p className="label">Try a real utterance</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {SAMPLES.map((sample) => (
                <button
                  key={sample.language}
                  type="button"
                  disabled={flow === 'thinking' || flow === 'transcribing'}
                  onClick={() => {
                    setLanguage(sample.language)
                    void sendTranscript(sample.text, null, sample.language)
                  }}
                  className="chip border-white/10 bg-white/5 text-slate-300 hover:border-saffron-500/40 hover:text-saffron-400 disabled:opacity-40"
                  title={sample.text}
                >
                  {LANGUAGE_LABEL[sample.language]} sample
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="card animate-risein border-brick-500/40 bg-brick-500/10 p-4 text-sm text-brick-300">
            {error}
          </div>
        )}
        {notice && !error && (
          <div className="card animate-risein border-saffron-500/40 bg-saffron-500/10 p-4 text-xs text-saffron-300">
            {notice}
          </div>
        )}

        {transcript && (
          <div className="card animate-risein p-4">
            <div className="flex items-center justify-between">
              <p className="label">What you said</p>
              <div className="flex gap-1.5">
                {sttProvider && (
                  <span className="chip border-white/10 bg-white/5 text-slate-400">
                    {sttProvider === 'bodhan-indic-transcribe'
                      ? `Bodhan ${capabilities?.stt.model ?? 'indic-transcribe'}`
                      : sttProvider === 'client-web-speech'
                        ? 'Browser speech engine'
                        : 'Typed'}
                  </span>
                )}
                {response?.draft.is_code_mixed && (
                  <span className="chip border-rain-500/30 bg-rain-500/10 text-rain-400">Code-mixed</span>
                )}
              </div>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-100">{transcript}</p>
          </div>
        )}

        {response && (
          <ResultCard
            response={response}
            speaking={speaking}
            onSpeak={() => void speakReply(response.reply_text, response.reply_language)}
            onReset={reset}
            canSpeak={(capabilities?.tts.enabled ?? false) || browserSpeechSupported()}
          />
        )}

        {response?.thinking?.length ? <ThinkingTrace steps={response.thinking} model={response.agent_model} /> : null}
      </section>

      <aside className="space-y-4">
        {response?.complaint ? (
          <div className="card overflow-hidden">
            <div className="border-b border-white/10 px-4 py-3">
              <p className="label">Where this ticket sits</p>
            </div>
            <MapView
              complaints={[response.complaint]}
              focus={
                response.complaint.latitude != null && response.complaint.longitude != null
                  ? {
                      latitude: response.complaint.latitude,
                      longitude: response.complaint.longitude,
                    }
                  : null
              }
              focusRadius={capabilities?.duplicate_radius_meters ?? 30}
              height="300px"
            />
          </div>
        ) : null}

        <VoiceTracker
          onSpeak={speakReply}
          ttsEnabled={(capabilities?.tts.enabled ?? false) || browserSpeechSupported()}
        />
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------
function FlowStrip({ flow }: { flow: FlowState }) {
  const states: FlowState[] = ['idle', 'listening', 'transcribing', 'thinking', 'result']
  const activeIndex = states.indexOf(flow)
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 font-mono text-[11px]">
      {states.map((state, index) => {
        const done = index < activeIndex
        const active = index === activeIndex
        return (
          <li key={state} className="flex flex-1 items-center gap-1">
            <span
              className={`whitespace-nowrap border px-2 py-1 tracking-wider transition ${
                active
                  ? 'border-saffron-400 bg-saffron-400 font-bold text-ink-980'
                  : done
                    ? 'border-metro-500/40 bg-metro-500/10 text-metro-300'
                    : 'border-white/10 text-slate-600'
              }`}
            >
              {done ? '[x]' : active ? '[>]' : '[ ]'} {String(index + 1).padStart(2, '0')}{' '}
              {FLOW_LABEL[state].toLowerCase()}
            </span>
            {index < states.length - 1 && <span className="ascii-rule" />}
          </li>
        )
      })}
    </ol>
  )
}

function MicButton({
  flow,
  level,
  onStart,
  onStop,
  disabled,
}: {
  flow: FlowState
  level: number
  onStart: () => void
  onStop: () => void
  disabled: boolean
}) {
  const listening = flow === 'listening'
  const busy = flow === 'transcribing' || flow === 'thinking'
  const [tick, setTick] = useState(0)

  // The waveform is redrawn on its own slow clock so it still moves while the
  // level is steady, and stops entirely when nothing is being recorded.
  useEffect(() => {
    if (!listening && !busy) return undefined
    const timer = window.setInterval(() => setTick((value) => value + 1), 90)
    return () => window.clearInterval(timer)
  }, [listening, busy])

  const meter = listening
    ? asciiMeter(Math.max(level, 0.08), 34, tick)
    : busy
      ? asciiMeter(0.22, 34, tick)
      : asciiMeter(0, 34, 0)

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div className="relative grid place-items-center">
        {listening && (
          <span className="absolute h-24 w-24 rounded-full bg-saffron-400/20 animate-pulsering" />
        )}
        <button
          type="button"
          onClick={listening ? onStop : onStart}
          disabled={disabled}
          aria-label={listening ? 'Stop recording' : 'Start recording'}
          className={`relative grid h-24 w-24 place-items-center border-2 text-3xl transition disabled:opacity-50 ${
            listening
              ? 'border-saffron-300 bg-saffron-400 text-ink-980'
              : busy
                ? 'border-white/20 bg-ink-800 text-slate-500'
                : 'border-saffron-400/60 bg-ink-800 text-saffron-400 hover:border-saffron-300 hover:bg-ink-700'
          }`}
        >
          {busy ? <span className="animate-spin text-xl">◌</span> : listening ? '■' : '🎙'}
        </button>
      </div>

      <pre
        aria-hidden="true"
        className={`m-0 select-none overflow-hidden whitespace-pre font-mono text-xs leading-none tracking-tighter transition-colors ${
          listening ? 'text-saffron-400' : busy ? 'text-rain-400/70' : 'text-white/10'
        }`}
      >
        {meter}
      </pre>
    </div>
  )
}

function LocationRow({
  state,
  location,
  onShare,
  onClear,
}: {
  state: 'idle' | 'asking' | 'granted' | 'refused'
  location: { latitude: number; longitude: number; accuracy: number } | null
  onShare: () => void
  onClear: () => void
}) {
  return (
    <div className="mt-5 border border-white/10 bg-ink-980/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="label">Location</p>
          <p className="mt-1 text-xs text-slate-400">
            {location
              ? `Device location shared: ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)} (±${Math.round(
                  location.accuracy,
                )} m)`
              : state === 'refused'
                ? 'Not shared. Describe the place in words and it will be recorded exactly as you say it.'
                : 'Optional. Sharing it lets NammaVoice spot reports about the same problem within 30 m.'}
          </p>
        </div>
        {location ? (
          <button type="button" className="btn-ghost" onClick={onClear}>
            Remove
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={onShare} disabled={state === 'asking'}>
            {state === 'asking' ? 'Asking...' : 'Share my location'}
          </button>
        )}
      </div>
    </div>
  )
}

function TypedFallback({ disabled, onSubmit }: { disabled: boolean; onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!text.trim()) return
        onSubmit(text)
        setText('')
      }}
    >
      <label className="label" htmlFor="typed-complaint">
        Or type it
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="typed-complaint"
          className="field"
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          placeholder="ನಮ್ಮ area ನಲ್ಲಿ garbage ತುಂಬಾ ಇದೆ..."
        />
        <button type="submit" className="btn-primary" disabled={disabled || !text.trim()}>
          Send
        </button>
      </div>
    </form>
  )
}

function ResultCard({
  response,
  speaking,
  canSpeak,
  onSpeak,
  onReset,
}: {
  response: VoiceChatResponse
  speaking: boolean
  canSpeak: boolean
  onSpeak: () => void
  onReset: () => void
}) {
  const complaint = response.complaint
  const draft = response.draft
  return (
    <div className="card animate-risein overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 p-4">
        <div className="flex-1">
          <p className="label">NammaVoice replied</p>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-100">{response.reply_text}</p>
        </div>
        <div className="flex gap-2">
          {canSpeak && (
            <button type="button" className="btn-ghost" onClick={onSpeak} disabled={speaking}>
              {speaking ? 'Speaking...' : '🔊 Hear it'}
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onReset}>
            New report
          </button>
        </div>
      </div>

      {response.needs_more_info && !complaint && (
        <div className="border-b border-white/10 bg-saffron-500/10 p-4 text-xs text-saffron-300">
          No ticket was created yet. NammaVoice only files a ticket once the category and the place are
          clear, because it will not fill in a location on your behalf.
          {draft.missing_fields.length > 0 && (
            <span className="ml-1 text-saffron-300">Still needed: {draft.missing_fields.join(', ')}.</span>
          )}
        </div>
      )}

      {complaint && (
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip border-saffron-500/40 bg-saffron-500/10 font-mono text-saffron-400">
              {complaint.ticket_id}
            </span>
            <span className="chip border-white/10 bg-white/5 text-slate-300">
              {CATEGORY_ICON[complaint.category]} {CATEGORY_LABEL[complaint.category]}
            </span>
            <span className="chip border-white/10 bg-white/5 text-slate-300">
              {DEPARTMENT_LABEL[complaint.department]}
            </span>
            <span className="chip border-rain-500/30 bg-rain-500/10 text-rain-400">
              {STATUS_LABEL[complaint.status]}
            </span>
            <span className="chip border-white/10 bg-white/5 text-slate-400">severity {complaint.severity}</span>
          </div>

          <dl className="grid gap-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="label">Place, as you said it</dt>
              <dd className="mt-1 text-slate-200">
                {complaint.location_text ?? 'Not described in words; only the shared coordinates are on record.'}
              </dd>
            </div>
            <div>
              <dt className="label">Coordinates</dt>
              <dd className="mt-1 text-slate-200">
                {complaint.latitude != null && complaint.longitude != null
                  ? `${complaint.latitude.toFixed(5)}, ${complaint.longitude.toFixed(5)} (${complaint.location_source.replace(/_/g, ' ')})`
                  : 'None recorded. NammaVoice does not invent coordinates.'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="label">Summary sent to the department</dt>
              <dd className="mt-1 text-slate-200">{complaint.summary_en}</dd>
            </div>
          </dl>

          <StatusTimeline complaint={complaint} />

          <div className="border border-white/10 bg-ink-980/50 p-3 text-[11px] leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">Submission channel:</span>{' '}
            {complaint.submission_channel}. This is not a filing into BBMP Sahaaya, Swachhata or any other
            government portal, and no portal has acknowledged it.
          </div>
        </div>
      )}

      {response.duplicates.length > 0 && (
        <div className="border-t border-white/10 bg-rain-500/5 p-4">
          <p className="text-xs font-semibold text-rain-400">
            {response.duplicates.length} earlier report{response.duplicates.length === 1 ? '' : 's'} within 30 m
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Your report is recorded separately and grouped with these, so the department sees one job rather
            than many. An administrator confirms the merge.
          </p>
          <ul className="mt-2 space-y-1.5">
            {response.duplicates.map((duplicate) => (
              <li key={duplicate.complaint_id} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-slate-300">{duplicate.ticket_id}</span>
                <span className="text-slate-400">{STATUS_LABEL[duplicate.status]}</span>
                <span className="text-rain-400">{duplicate.distance_meters} m away</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function StatusTimeline({ complaint }: { complaint: Complaint }) {
  const reached = new Set(complaint.status_history.map((event) => event.status))
  return (
    <div>
      <p className="label">Progress</p>
      <ol className="mt-2 space-y-2">
        {STATUS_ORDER.map((status) => {
          const event = [...complaint.status_history].reverse().find((item) => item.status === status)
          const isCurrent = complaint.status === status
          const isDone = reached.has(status)
          return (
            <li key={status} className="flex items-start gap-2.5 text-xs">
              <span
                className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                  isCurrent ? 'bg-saffron-400 ring-2 ring-saffron-500/30' : isDone ? 'bg-metro-500' : 'bg-white/15'
                }`}
              />
              <div className="flex-1">
                <span className={isCurrent ? 'font-semibold text-saffron-400' : isDone ? 'text-slate-200' : 'text-slate-500'}>
                  {STATUS_LABEL[status]}
                </span>
                {event && (
                  <span className="ml-2 text-slate-500">
                    {new Date(event.at).toLocaleString()} · {event.actor}
                  </span>
                )}
                {event?.note && <p className="mt-0.5 text-[11px] text-slate-500">{event.note}</p>}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const KIND_STYLE: Record<ThinkingStep['kind'], string> = {
  reasoning: 'border-rain-500/30 bg-rain-500/10 text-rain-400',
  tool_call: 'border-saffron-500/30 bg-saffron-500/10 text-saffron-400',
  tool_result: 'border-metro-500/30 bg-metro-500/10 text-metro-400',
  answer: 'border-white/15 bg-white/5 text-slate-300',
  error: 'border-brick-500/40 bg-brick-500/10 text-brick-300',
}

function ThinkingTrace({ steps, model }: { steps: ThinkingStep[]; model: string | null }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="card animate-risein overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <span className="font-mono text-xs uppercase tracking-[0.18em] text-slate-300">
          ── ai thinking
          <span className="ml-2 normal-case tracking-normal text-slate-600">
            {model ? `${model} · thinking on` : 'deterministic keyword classifier'} · {steps.length} steps
          </span>
        </span>
        <span className="font-mono text-slate-500">{open ? '[-]' : '[+]'}</span>
      </button>
      {open && (
        <ol className="space-y-2 border-t border-white/10 bg-ink-980/60 p-4">
          {steps.map((step) => (
            <li key={`${step.step}-${step.kind}`} className="flex gap-3">
              <span className={`chip h-fit shrink-0 uppercase ${KIND_STYLE[step.kind]}`}>
                {step.kind.replace('_', ' ')}
              </span>
              <div className="min-w-0">
                <p className="font-mono text-xs font-semibold text-slate-200">
                  <span className="text-saffron-400/70">$</span> {step.label}
                </p>
                {step.detail && (
                  <p className="mt-0.5 break-words font-mono text-[11px] leading-relaxed text-slate-500">
                    {step.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function VoiceTracker({
  onSpeak,
  ttsEnabled,
}: {
  onSpeak: (text: string, language: Language) => Promise<void>
  ttsEnabled: boolean
}) {
  const [ticketId, setTicketId] = useState('')
  const [complaint, setComplaint] = useState<Complaint | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault()
    const id = ticketId.trim().toUpperCase()
    if (!id) return
    setBusy(true)
    setError(null)
    try {
      setComplaint(await api.byTicketId(id))
    } catch (lookupError) {
      setComplaint(null)
      setError(
        lookupError instanceof ApiError && lookupError.status === 404
          ? `No ticket with id ${id}. Check the number you were given.`
          : lookupError instanceof ApiError
            ? lookupError.message
            : 'Lookup failed.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card p-4">
      <h3 className="font-mono text-sm font-bold uppercase tracking-[0.18em] text-slate-100">voice tracker</h3>
      <p className="mt-0.5 text-xs text-slate-400">
        Enter the ticket number you were given to hear where it stands.
      </p>
      <form className="mt-3 flex gap-2" onSubmit={lookup}>
        <input
          className="field font-mono"
          value={ticketId}
          onChange={(event) => setTicketId(event.target.value)}
          placeholder="NV-20261128-0001"
          aria-label="Ticket number"
        />
        <button type="submit" className="btn-primary" disabled={busy || !ticketId.trim()}>
          {busy ? '...' : 'Track'}
        </button>
      </form>

      {error && <p className="mt-3 text-xs text-brick-300">{error}</p>}

      {complaint && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip border-white/10 bg-white/5 text-slate-300">
              {CATEGORY_ICON[complaint.category]} {CATEGORY_LABEL[complaint.category]}
            </span>
            <span className="chip border-rain-500/30 bg-rain-500/10 text-rain-400">
              {STATUS_LABEL[complaint.status]}
            </span>
            {complaint.is_duplicate_of && (
              <span className="chip border-saffron-500/40 bg-amber-500/10 text-saffron-300">
                merged into an earlier ticket
              </span>
            )}
          </div>
          <p className="text-xs text-slate-300">{complaint.summary_en}</p>
          <StatusTimeline complaint={complaint} />
          {ttsEnabled && (
            <button
              type="button"
              className="btn-ghost w-full"
              onClick={() =>
                void onSpeak(
                  `Ticket ${complaint.ticket_id}: ${STATUS_LABEL[complaint.status]}. ${complaint.summary_en}`,
                  'en',
                )
              }
            >
              🔊 Hear the status
            </button>
          )}
          <p className="text-[11px] text-slate-500">Channel: {complaint.submission_channel}</p>
        </div>
      )}
    </div>
  )
}
