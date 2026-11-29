import { lazy, Suspense, useEffect, useState } from 'react'
import AdminDashboard from './components/AdminDashboard'
import CitizenVoiceApp from './components/CitizenVoiceApp'

// three.js is most of the bundle and none of the interface depends on it, so
// the building loads after the page is usable, on its own chunk.
const VidhanaSoudha = lazy(() => import('./components/VidhanaSoudha'))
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
      <Suspense fallback={null}>
        <VidhanaSoudha recede={mode === 'admin'} />
      </Suspense>

      {/* The masthead is a line of text, not a bar: the name, the one switch,
          and a hairline underneath. */}
      <header className="sticky top-0 z-30 bg-canvas/75 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-6xl items-baseline justify-between gap-4 px-6 py-5">
          <div className="flex items-baseline gap-3">
            <span className="font-sans text-[15px] font-medium tracking-[0.14em] text-ink">NammaVoice</span>
            <span className="hidden text-[13px] text-ink-faint sm:inline">Bengaluru</span>
          </div>
          <nav className="flex items-baseline gap-5" aria-label="Switch between the citizen app and the admin view">
            <ModeButton active={mode === 'citizen'} onClick={() => setMode('citizen')}>
              report
            </ModeButton>
            <ModeButton active={mode === 'admin'} onClick={() => setMode('admin')}>
              desk
            </ModeButton>
          </nav>
        </div>
        <div className="mx-auto w-full max-w-6xl px-6">
          <div className="rule" />
        </div>
      </header>

      {apiError && (
        <div className="mx-auto w-full max-w-6xl px-6 pt-6">
          <p className="text-sm text-clay">
            {apiError}{' '}
            <span className="text-ink-faint">Start the API with uvicorn app.main:app --port 8000.</span>
          </p>
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl px-6 py-10 lg:py-14">
        {mode === 'citizen' ? (
          <CitizenVoiceApp capabilities={capabilities} />
        ) : (
          <AdminDashboard capabilities={capabilities} />
        )}
      </main>

      <footer className="mx-auto w-full max-w-6xl px-6 pb-12">
        <div className="rule" />
        <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 pt-4">
          <p className="max-w-xl text-[13px] leading-relaxed text-ink-faint">
            Routed through{' '}
            <span className="text-leaf-200">
              {capabilities?.submission_channel ??
                'NammaVoice Verified Demo Bridge (Simulated Administrative Updates)'}
            </span>
            . There is no authorised government portal API here, so status changes are simulated, never
            acknowledgements from BBMP Sahaaya or Swachhata.
          </p>
          <CapabilityLine capabilities={capabilities} />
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
      className={`rounded-[2px] px-2 pb-1 pt-0.5 text-sm transition-colors duration-150 ${
        active
          ? 'border-b border-leaf-300 text-leaf-300'
          : 'border-b border-transparent text-ink-faint hover:bg-leaf-700/35 hover:text-ink'
      }`}
    >
      {children}
    </button>
  )
}

/** What is actually live, stated plainly. No badges, no colour coding. */
function CapabilityLine({ capabilities }: { capabilities: Capabilities | null }) {
  if (!capabilities) return null
  const parts = [
    `speech ${capabilities.stt.enabled ? 'live' : 'off'}`,
    `voice ${capabilities.tts.enabled ? 'live' : 'browser'}`,
    `model ${capabilities.agent.enabled ? (capabilities.agent.model.split('/').pop() ?? 'on') : 'keyword fallback'}`,
  ]
  return <p className="font-mono text-[10px] tracking-wider text-ink-faint">{parts.join('   ·   ')}</p>
}
