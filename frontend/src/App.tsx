import { useEffect, useState } from 'react'
import AdminDashboard from './components/AdminDashboard'
import AsciiBackdrop from './components/AsciiBackdrop'
import CitizenVoiceApp from './components/CitizenVoiceApp'
import { api, ApiError } from './lib/api'
import type { Capabilities } from './types'

type Mode = 'citizen' | 'admin'

export default function App() {
  const [mode, setMode] = useState<Mode>('citizen')
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null)
  const [apiError, setApiError] = useState<string | null>(null)

  useEffect(() => {
    api
      .capabilities()
      .then((value) => {
        setCapabilities(value)
        setApiError(null)
      })
      .catch((error: unknown) =>
        setApiError(error instanceof ApiError ? error.message : 'Could not reach the NammaVoice API.'),
      )
  }, [])

  return (
    <div className="relative min-h-full">
      <AsciiBackdrop />

      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink-980/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center border border-saffron-400/60 bg-saffron-400/10 text-xl font-black text-saffron-400">
              ನ
            </div>
            <div>
              <h1 className="font-mono text-base font-bold leading-tight tracking-[0.2em] text-slate-50">
                NAMMAVOICE
              </h1>
              <p className="font-mono text-[10px] tracking-wider text-slate-500">
                voice-first civic console · ಕನ್ನಡ · తెలుగు · हिंदी · EN
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <CapabilityPills capabilities={capabilities} />
            <nav
              className="flex border border-white/15 bg-ink-900/70 p-0.5"
              aria-label="Switch between the citizen app and the admin dashboard"
            >
              <ModeButton active={mode === 'citizen'} onClick={() => setMode('citizen')}>
                citizen
              </ModeButton>
              <ModeButton active={mode === 'admin'} onClick={() => setMode('admin')}>
                admin
              </ModeButton>
            </nav>
          </div>
        </div>
      </header>

      {apiError && (
        <div className="mx-auto mt-4 max-w-7xl px-4">
          <div className="card border-brick-500/40 bg-brick-500/10 p-4 text-sm text-brick-300">
            <p className="font-mono text-xs uppercase tracking-wider text-brick-400">api unreachable</p>
            <p className="mt-1">{apiError}</p>
            <p className="mt-1 font-mono text-[11px] text-brick-300/70">
              $ uvicorn app.main:app --reload --port 8000
            </p>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6">
        {mode === 'citizen' ? (
          <CitizenVoiceApp capabilities={capabilities} />
        ) : (
          <AdminDashboard capabilities={capabilities} />
        )}
      </main>

      <footer className="relative mx-auto max-w-7xl px-4 pb-10 pt-2">
        <div className="flex items-center gap-2">
          <span className="ascii-rule" />
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-slate-600">transparency</span>
          <span className="ascii-rule" />
        </div>
        {/* The skyline art runs behind this block, so the text gets its own
            backing rather than relying on the art staying faint. */}
        <div className="mx-auto mt-3 max-w-3xl bg-ink-980/80 px-4 py-3 backdrop-blur-[2px]">
          <p className="text-center font-mono text-[11px] leading-relaxed text-slate-400">
            Every ticket is routed through{' '}
            <span className="text-saffron-400">
              {capabilities?.submission_channel ??
                'NammaVoice Verified Demo Bridge (Simulated Administrative Updates)'}
            </span>
            .
          </p>
          <p className="mt-1 text-center font-mono text-[11px] leading-relaxed text-slate-500">
            No authorised government portal API. Status changes are simulated administrative updates, not
            acknowledgements from BBMP Sahaaya, Swachhata or any other portal.
          </p>
        </div>
      </footer>
    </div>
  )
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider transition ${
        active ? 'bg-saffron-400 text-ink-980' : 'text-slate-400 hover:text-saffron-300'
      }`}
    >
      {active ? `[${children}]` : children}
    </button>
  )
}

function CapabilityPills({ capabilities }: { capabilities: Capabilities | null }) {
  if (!capabilities) return null
  const items = [
    { label: 'stt', on: capabilities.stt.enabled, title: `Bodhan ${capabilities.stt.model}` },
    { label: 'tts', on: capabilities.tts.enabled, title: `Bodhan ${capabilities.tts.model}` },
    { label: 'agent', on: capabilities.agent.enabled, title: capabilities.agent.model },
  ]
  return (
    <div className="flex items-center gap-1.5">
      {items.map((item) => (
        <span
          key={item.label}
          title={`${item.title} — ${item.on ? 'live' : 'unavailable, using fallback'}`}
          className={`chip ${
            item.on
              ? 'border-metro-500/40 bg-metro-500/10 text-metro-300'
              : 'border-saffron-500/40 bg-saffron-500/10 text-saffron-300'
          }`}
        >
          {item.on ? '●' : '○'} {item.label}
        </span>
      ))}
    </div>
  )
}
