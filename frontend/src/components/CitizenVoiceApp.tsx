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
  toSpeechWav,
  startWebSpeech,
  webSpeechSupported,
  type RecordingHandle,
} from '../lib/speech'
import {
  CATEGORY_LABEL,
  DEPARTMENT_LABEL,
  LANGUAGE_LABEL,
  STATUS_LABEL,
  STATUS_ORDER,
  type Capabilities,
  type Complaint,
  type MediaAsset,
  type Language,
  type ThinkingStep,
  type VoiceChatResponse,
} from '../types'
import MapView from './MapView'

/** The five states of the voice intake flow. */
type FlowState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'result'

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
  // Files are staged here until a ticket exists to hang them on, so nothing
  // is uploaded for a report that was never filed.
  const [attachments, setAttachments] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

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
      // Explicit override: a sample sets the language and sends in the same
      // click, and the state update has not applied at that point.
      languageOverride?: Language,
    ) => {
      const cleaned = text.trim()
      if (!cleaned) {
        setError('I did not catch anything. Please speak again, or type it.')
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

        if (result.complaint && attachments.length > 0) {
          setUploading(true)
          const failures: string[] = []
          for (const file of attachments) {
            try {
              await api.attachMedia(result.complaint.id, file)
            } catch (uploadError) {
              failures.push(
                uploadError instanceof ApiError ? uploadError.message : `${file.name} failed to upload`,
              )
            }
          }
          try {
            // Re-read so the ticket shown includes whatever actually landed.
            const refreshed = await api.complaint(result.complaint.id)
            setResponse({ ...result, complaint: refreshed })
          } catch {
            // The ticket exists either way; the attachments just will not show.
          }
          setAttachments([])
          setUploading(false)
          if (failures.length > 0) setNotice(failures.join(' '))
        }
      } catch (chatError) {
        setError(chatError instanceof ApiError ? chatError.message : 'Something went wrong.')
        setFlow('idle')
      }
    },
    [language, location, attachments],
  )

  const beginListening = useCallback(async () => {
    setError(null)
    setNotice(null)
    setResponse(null)
    setTranscript('')
    setInterim('')

    // Browser recognition only when the server has no speech key: Bodhan
    // handles code-mixed Indian speech far better than the browser engine.
    if (!sttLive || !micSupported()) {
      if (!webSpeechSupported()) {
        setError('Speech input is unavailable in this browser. Please type it instead.')
        return
      }
      setFlow('listening')
      setNotice(
        sttLive
          ? 'This browser cannot record audio, so the browser speech engine is being used.'
          : 'Server speech to text is not configured, so the browser engine is being used. It is weaker on code-mixed speech.',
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
      setError('Microphone permission was denied. You can type it instead.')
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
        setError('That recording was too short. Hold while you speak.')
        setFlow('idle')
        return
      }
      const result = await api.transcribe(await toSpeechWav(audio), language)
      await sendTranscript(result.transcript, result.provider)
    } catch (transcribeError) {
      const message = transcribeError instanceof Error ? transcribeError.message : 'Transcription failed.'
      setError(`${message} You can type it instead.`)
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
        // Server speech refused, so fall back rather than leave silence.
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
    setAttachments([])
  }

  const busy = flow === 'transcribing' || flow === 'thinking'
  const listening = flow === 'listening'

  return (
    <div className="max-w-2xl space-y-14">
      <section>
        <h1 className="display text-[clamp(30px,4.2vw,46px)] leading-[1.08]">
          Report a problem.
          <br />
          <span className="text-ink-muted">Just speak.</span>
        </h1>
        <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-muted">
          Kannada, Telugu, Hindi or English — or any mix of them, the way you would actually say it.
        </p>

        {/* The one focal control, with the live level beside it. */}
        <div className="mt-10 flex flex-wrap items-center gap-6">
          <MicButton
            listening={listening}
            busy={busy}
            level={level}
            onStart={beginListening}
            onStop={stopListening}
          />
          {/* On a phone this drops under the microphone rather than being
              squeezed into a four-word column beside it. */}
          <div className="min-w-0 flex-1 basis-full sm:basis-auto">
            <p className="text-sm text-ink-muted">
              {listening
                ? 'Listening. Press again when you are done.'
                : flow === 'transcribing'
                  ? 'Transcribing.'
                  : flow === 'thinking'
                    ? 'Working out the category, checking for reports nearby.'
                    : flow === 'result'
                      ? 'Press to report something else.'
                      : 'Press and describe the problem.'}
            </p>
            {interim && <p className="mt-1 text-sm text-ink">{interim}</p>}
          </div>
        </div>

        {/* Everything secondary lives on one quiet line. */}
        <div className="rule mt-10 flex flex-wrap items-center gap-x-8 gap-y-3 pt-4 text-sm">
          <div className="flex items-center gap-3">
            {(Object.keys(LANGUAGE_LABEL) as Language[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLanguage(code)}
                disabled={listening || flow === 'transcribing'}
                className={`-mx-1 rounded-[2px] px-1.5 py-0.5 transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40 ${
                  language === code
                    ? 'bg-leaf-700/45 font-medium text-leaf-400'
                    : 'text-ink-faint hover:bg-leaf-700/30 hover:text-ink'
                }`}
              >
                {LANGUAGE_LABEL[code]}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="link"
            onClick={() => fileInputRef.current?.click()}
            disabled={listening || busy}
          >
            add a photo or video
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            // On a phone this opens the rear camera rather than the gallery,
            // which is what someone standing in front of the pothole wants.
            capture="environment"
            multiple
            className="hidden"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? [])
              setAttachments((current) => [...current, ...picked].slice(0, 4))
              event.target.value = ''
            }}
          />

          {location ? (
            <span className="text-ink-faint">
              location shared ±{Math.round(location.accuracy)} m{' '}
              <button
                type="button"
                className="link ml-1"
                onClick={() => {
                  setLocation(null)
                  setLocationState('idle')
                }}
              >
                remove
              </button>
            </span>
          ) : (
            <button type="button" className="link" onClick={shareLocation} disabled={locationState === 'asking'}>
              {locationState === 'asking' ? 'asking…' : 'share my location'}
            </button>
          )}
        </div>

        {attachments.length > 0 && (
          <ul className="mt-4 flex flex-wrap gap-3">
            {attachments.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center gap-2 text-[13px] text-ink-muted">
                <StagedThumb file={file} />
                <span className="max-w-[9rem] truncate">{file.name}</span>
                <button
                  type="button"
                  className="text-ink-faint transition hover:text-clay"
                  onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}
                  aria-label={`Remove ${file.name}`}
                >
                  remove
                </button>
              </li>
            ))}
          </ul>
        )}

        <TypedEntry
          disabled={listening || busy}
          onSubmit={(text) => void sendTranscript(text, null)}
        />

        <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-faint">
          <span>try</span>
          {SAMPLES.map((sample) => (
            <button
              key={sample.language}
              type="button"
              disabled={busy}
              title={sample.text}
              onClick={() => {
                setLanguage(sample.language)
                void sendTranscript(sample.text, null, sample.language)
              }}
              className="-mx-1 rounded-[2px] px-1 py-0.5 text-ink-muted underline-offset-[5px] transition-colors duration-150 hover:bg-leaf-700/30 hover:text-leaf-300 hover:underline disabled:pointer-events-none disabled:opacity-40"
            >
              {LANGUAGE_LABEL[sample.language]}
            </button>
          ))}
        </p>
      </section>

      {attachments.length > 0 && (
        <p className="text-[13px] leading-relaxed text-ink-faint">
          {attachments.length} file{attachments.length === 1 ? '' : 's'} will be attached once the ticket
          is raised. Nothing is uploaded for a report that is never filed.
        </p>
      )}
      {uploading && <p className="text-[13px] text-ink-muted">Attaching files…</p>}

      {error && <p className="text-sm text-clay">{error}</p>}
      {notice && !error && <p className="text-[13px] leading-relaxed text-ink-faint">{notice}</p>}

      {transcript && (
        <section>
          <p className="label">you said</p>
          <p className="mt-3 text-[17px] leading-relaxed text-ink">{transcript}</p>
          <p className="mt-2 text-[13px] text-ink-faint">
            {sttProvider === 'bodhan-indic-transcribe'
              ? `heard by ${capabilities?.stt.model ?? 'indic-transcribe'}`
              : sttProvider === 'client-web-speech'
                ? 'heard by the browser speech engine'
                : 'typed'}
            {response?.draft.is_code_mixed ? ' · code-mixed' : ''}
          </p>
        </section>
      )}

      {response && (
        <Outcome
          response={response}
          speaking={speaking}
          canSpeak={(capabilities?.tts.enabled ?? false) || browserSpeechSupported()}
          radius={capabilities?.duplicate_radius_meters ?? 30}
          onSpeak={() => void speakReply(response.reply_text, response.reply_language)}
          onReset={reset}
        />
      )}

      <Tracker
        onSpeak={speakReply}
        canSpeak={(capabilities?.tts.enabled ?? false) || browserSpeechSupported()}
      />
    </div>
  )
}

// ---------------------------------------------------------------------
function MicButton({
  listening,
  busy,
  level,
  onStart,
  onStop,
}: {
  listening: boolean
  busy: boolean
  level: number
  onStart: () => void
  onStop: () => void
}) {
  const [tick, setTick] = useState(0)
  const [seconds, setSeconds] = useState(0)

  // The waveform keeps its own slow clock, so it still moves at a steady
  // level, and stops completely when nothing is being recorded.
  useEffect(() => {
    if (!listening && !busy) return undefined
    const timer = window.setInterval(() => setTick((value) => value + 1), 90)
    return () => window.clearInterval(timer)
  }, [listening, busy])

  // How long you have been talking. People stop guessing once they can see it.
  useEffect(() => {
    if (!listening) {
      setSeconds(0)
      return undefined
    }
    const started = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250)
    return () => window.clearInterval(timer)
  }, [listening])

  return (
    <div className="flex items-center gap-4">
      <span className="relative grid place-items-center">
        {listening && (
          <span
            aria-hidden="true"
            className="absolute h-[74px] w-[74px] rounded-full bg-leaf-300/25 animate-pulsering motion-reduce:hidden"
          />
        )}
      <button
        type="button"
        onClick={listening ? onStop : onStart}
        disabled={busy}
        aria-label={listening ? 'Stop recording' : 'Start recording'}
        className={`grid h-[74px] w-[74px] place-items-center rounded-full border transition disabled:opacity-40 ${
          listening
            ? 'border-leaf-300 bg-leaf-300 text-canvas'
            : 'border-ink/45 text-ink hover:border-leaf-300 hover:bg-leaf-700/40'
        }`}
      >
        {/* A disc while idle, a square while recording: press to stop. */}
        <span className={`block ${listening ? 'h-4 w-4 bg-canvas' : 'h-4 w-4 rounded-full bg-current'}`} />
      </button>
      </span>

      <div className="flex min-w-0 flex-col gap-1">
        <pre
          aria-hidden="true"
          className={`m-0 select-none overflow-hidden whitespace-pre font-mono text-xs leading-none tracking-tighter transition-colors ${
            listening ? 'text-leaf-200' : busy ? 'text-ink-muted' : 'text-ink/15'
          }`}
        >
          {listening
            ? asciiMeter(Math.max(level, 0.08), 24, tick)
            : busy
              ? asciiMeter(0.2, 24, tick)
              : asciiMeter(0, 24, 0)}
        </pre>
        {listening && (
          <span className="font-mono text-[11px] text-leaf-200" role="timer">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} · recording
          </span>
        )}
      </div>
    </div>
  )
}

function StagedThumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    // Object URLs hold the file in memory until they are revoked.
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  if (!url) return <span className="h-10 w-10 bg-canvas-sink" />
  return file.type.startsWith('video/') ? (
    <video src={url} className="h-10 w-10 object-cover" muted />
  ) : (
    <img src={url} alt="" className="h-10 w-10 object-cover" />
  )
}

/** Attachments that are on the ticket, served from the API. */
function Attachments({ media }: { media: MediaAsset[] }) {
  if (media.length === 0) return null
  const withFix = media.filter((item) => item.exif_latitude != null)
  return (
    <div>
      <p className="label">attached</p>
      <ul className="mt-3 flex flex-wrap gap-3">
        {media.map((item) => (
          <li key={item.id}>
            <a href={api.mediaUrl(item.id)} target="_blank" rel="noreferrer" title={item.original_filename ?? ''}>
              {item.kind === 'video' ? (
                <video src={api.mediaUrl(item.id)} className="h-24 w-32 object-cover" controls muted />
              ) : (
                <img
                  src={api.mediaUrl(item.id)}
                  alt={item.original_filename ?? 'Attached photo'}
                  className="h-24 w-32 object-cover"
                />
              )}
            </a>
            <p className="mt-1 text-[12px] text-ink-faint">
              {Math.max(1, Math.round(item.byte_size / 1024))} KB
            </p>
          </li>
        ))}
      </ul>
      {withFix.length > 0 && (
        <p className="mt-3 max-w-lg text-[13px] leading-relaxed text-ink-muted">
          {withFix.length === 1 ? 'One file carries' : `${withFix.length} files carry`} a location fix of
          its own ({withFix[0]?.exif_latitude?.toFixed(5)}, {withFix[0]?.exif_longitude?.toFixed(5)}). It
          is recorded against the file as evidence of where the camera stood, and deliberately not applied
          to the ticket.
        </p>
      )}
    </div>
  )
}

function TypedEntry({ disabled, onSubmit }: { disabled: boolean; onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="mt-6 flex items-end gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!text.trim()) return
        onSubmit(text)
        setText('')
      }}
    >
      <input
        className="field"
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        placeholder="or type it"
        aria-label="Type your complaint"
      />
      <button type="submit" className="link-strong shrink-0 pb-2" disabled={disabled || !text.trim()}>
        send
      </button>
    </form>
  )
}

function Outcome({
  response,
  speaking,
  canSpeak,
  radius,
  onSpeak,
  onReset,
}: {
  response: VoiceChatResponse
  speaking: boolean
  canSpeak: boolean
  radius: number
  onSpeak: () => void
  onReset: () => void
}) {
  const complaint = response.complaint
  const draft = response.draft

  return (
    <section className="space-y-10">
      <div>
        <p className="text-[19px] leading-relaxed text-ink">{response.reply_text}</p>
        <div className="mt-4 flex flex-wrap gap-6">
          {canSpeak && (
            <button type="button" className="link-strong" onClick={onSpeak} disabled={speaking}>
              {speaking ? 'speaking…' : 'hear it'}
            </button>
          )}
          <button type="button" className="link" onClick={onReset}>
            new report
          </button>
        </div>
      </div>

      {response.needs_more_info && !complaint && (
        <p className="max-w-lg text-sm leading-relaxed text-ink-muted">
          Nothing was filed yet. A ticket is only raised once the category and the place are both clear,
          because the location is never filled in on your behalf.
          {draft.missing_fields.length > 0 && (
            <span className="text-ink-faint"> Still needed: {draft.missing_fields.join(', ')}.</span>
          )}
        </p>
      )}

      {complaint && (
        <>
          <div>
            <p className="label">ticket</p>
            <p className="mt-2 font-mono text-[26px] tracking-tight text-leaf-200">{complaint.ticket_id}</p>
            <p className="mt-1 text-sm text-ink-muted">
              {CATEGORY_LABEL[complaint.category]} · {DEPARTMENT_LABEL[complaint.department]} · severity{' '}
              {complaint.severity}
            </p>
          </div>

          <dl className="rule">
            <Fact label="place, as you said it">
              {complaint.location_text ?? 'Not described in words; only the shared coordinates are on record.'}
            </Fact>
            <Fact label="coordinates">
              {complaint.latitude != null && complaint.longitude != null
                ? `${complaint.latitude.toFixed(5)}, ${complaint.longitude.toFixed(5)} · ${complaint.location_source.replace(/_/g, ' ')}`
                : 'None recorded. Nothing is invented.'}
            </Fact>
            <Fact label="sent to the department">{complaint.summary_en}</Fact>
          </dl>

          <Attachments media={complaint.media} />

          <Progress complaint={complaint} />

          {complaint.latitude != null && complaint.longitude != null && (
            <MapView
              complaints={[complaint]}
              focus={{ latitude: complaint.latitude, longitude: complaint.longitude }}
              focusRadius={radius}
              height="260px"
            />
          )}
        </>
      )}

      {response.duplicates.length > 0 && (
        <div className="rule pt-5">
          <p className="label">
            {response.duplicates.length} earlier report{response.duplicates.length === 1 ? '' : 's'} within{' '}
            {radius} m
          </p>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">
            Yours is recorded separately and grouped with these, so the department sees one job rather than
            many. A person confirms the merge.
          </p>
          <ul className="mt-4">
            {response.duplicates.map((duplicate) => (
              <li
                key={duplicate.complaint_id}
                className="rule flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2 text-sm"
              >
                <span className="font-mono text-ink-muted">{duplicate.ticket_id}</span>
                <span className="text-ink-faint">{STATUS_LABEL[duplicate.status]}</span>
                <span className="text-leaf-200">{duplicate.distance_meters} m</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {response.thinking.length > 0 && <Thinking steps={response.thinking} model={response.agent_model} />}
    </section>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rule row">
      <dt className="label pt-1">{label}</dt>
      <dd className="max-w-lg flex-1 text-right text-sm leading-relaxed text-ink">{children}</dd>
    </div>
  )
}

function Progress({ complaint }: { complaint: Complaint }) {
  const reached = new Set(complaint.status_history.map((event) => event.status))
  return (
    <div>
      <p className="label">progress</p>
      <ol className="mt-3">
        {STATUS_ORDER.map((status) => {
          const event = [...complaint.status_history].reverse().find((item) => item.status === status)
          const current = complaint.status === status
          const done = reached.has(status)
          return (
            <li key={status} className="rule flex items-baseline justify-between gap-6 py-2 text-sm">
              <span className={current ? 'text-leaf-200' : done ? 'text-ink' : 'text-ink-faint'}>
                {current ? '→ ' : done ? '· ' : '  '}
                {STATUS_LABEL[status]}
              </span>
              <span className="font-mono text-[13px] text-ink-faint">
                {event ? new Date(event.at).toLocaleString() : '—'}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Thinking({ steps, model }: { steps: ThinkingStep[]; model: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rule pt-5">
      <button type="button" onClick={() => setOpen((value) => !value)} className="link-strong">
        {open ? 'hide' : 'show'} how this was decided ({steps.length} steps)
      </button>
      <p className="mt-1 text-[13px] text-ink-faint">
        {model ? `${model}, thinking enabled` : 'deterministic keyword classifier'}
      </p>
      {open && (
        <ol className="mt-5 space-y-4">
          {steps.map((step) => (
            <li key={`${step.step}-${step.kind}`}>
              <p className="text-sm text-ink">
                <span className="text-ink-faint">{step.kind.replace('_', ' ')}</span> {step.label}
              </p>
              {step.detail && (
                <p className="mt-1 break-words font-mono text-[13px] leading-relaxed text-ink-muted">
                  {step.detail}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function Tracker({
  onSpeak,
  canSpeak,
}: {
  onSpeak: (text: string, language: Language) => Promise<void>
  canSpeak: boolean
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
          ? `No ticket ${id}.`
          : lookupError instanceof ApiError
            ? lookupError.message
            : 'Lookup failed.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rule pt-8">
      <p className="label">already have a ticket number</p>
      <form className="mt-4 flex items-end gap-4" onSubmit={lookup}>
        <input
          className="field font-mono"
          value={ticketId}
          onChange={(event) => setTicketId(event.target.value)}
          placeholder="NV-20261128-0001"
          aria-label="Ticket number"
        />
        <button type="submit" className="link-strong shrink-0 pb-2" disabled={busy || !ticketId.trim()}>
          {busy ? '…' : 'track'}
        </button>
      </form>

      {error && <p className="mt-3 text-sm text-clay">{error}</p>}

      {complaint && (
        <div className="mt-8 space-y-6">
          <div>
            <p className="font-mono text-lg text-leaf-200">{complaint.ticket_id}</p>
            <p className="mt-1 text-sm text-ink-muted">
              {CATEGORY_LABEL[complaint.category]} · {STATUS_LABEL[complaint.status]}
              {complaint.is_duplicate_of ? ' · merged into an earlier ticket' : ''}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-ink">{complaint.summary_en}</p>
          <Progress complaint={complaint} />
          {canSpeak && (
            <button
              type="button"
              className="link-strong"
              onClick={() =>
                void onSpeak(
                  `Ticket ${complaint.ticket_id}: ${STATUS_LABEL[complaint.status]}. ${complaint.summary_en}`,
                  'en',
                )
              }
            >
              hear the status
            </button>
          )}
        </div>
      )}
    </section>
  )
}
