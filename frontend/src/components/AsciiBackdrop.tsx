import { useEffect, useMemo, useRef, useState } from 'react'
import { BENGALURU_SKYLINE, SHIMMER_GLYPHS, seededRandom } from '../lib/ascii'

/**
 * The fixed ASCII backdrop: a Bengaluru skyline in text, with a sparse field
 * of shimmering characters above it standing in for monsoon drizzle.
 *
 * Three things keep it from fighting the content it sits behind: it is faint,
 * it is masked to fade out where the page is densest, and it stops animating
 * when the viewer prefers reduced motion. It carries no information, so it is
 * hidden from assistive technology.
 */
export default function AsciiBackdrop() {
  const [frame, setFrame] = useState(0)
  const reduced = usePrefersReducedMotion()
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (reduced) return undefined
    // Slow on purpose: a text grid redrawn 60 times a second is a strobe, not
    // an atmosphere.
    timer.current = window.setInterval(() => setFrame((value) => value + 1), 420)
    return () => {
      if (timer.current != null) window.clearInterval(timer.current)
    }
  }, [reduced])

  const drizzle = useMemo(() => buildDrizzle(frame), [frame])

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* Warm gulmohar glow, cool monsoon sky. */}
      <div className="absolute inset-0 bg-[radial-gradient(1100px_540px_at_12%_-8%,rgba(255,176,32,0.14),transparent_62%),radial-gradient(900px_520px_at_88%_4%,rgba(167,139,250,0.14),transparent_58%),radial-gradient(800px_600px_at_50%_110%,rgba(52,211,153,0.10),transparent_60%)]" />

      <pre className="absolute inset-x-0 top-10 m-0 select-none whitespace-pre text-center font-mono text-[10px] leading-[1.05] text-rain-300/20 sm:text-[12px]">
        {drizzle}
      </pre>

      <pre className="absolute inset-x-0 bottom-0 m-0 select-none whitespace-pre text-center font-mono text-[8px] leading-[1.02] text-saffron-400/30 sm:text-[11px] lg:text-[13px]">
        {BENGALURU_SKYLINE}
      </pre>

      {/* Darkens the middle band, where the page is densest, and leaves the
          skyline along the bottom edge readable. */}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(6,10,20,0.35)_0%,rgba(6,10,20,0.80)_30%,rgba(6,10,20,0.80)_62%,rgba(6,10,20,0.30)_88%,rgba(6,10,20,0.10)_100%)]" />
    </div>
  )
}

const DRIZZLE_ROWS = 14
const DRIZZLE_COLUMNS = 120

/** A sparse character field; roughly one glyph in twelve cells is lit. */
function buildDrizzle(frame: number): string {
  const rows: string[] = []
  for (let row = 0; row < DRIZZLE_ROWS; row += 1) {
    let line = ''
    for (let column = 0; column < DRIZZLE_COLUMNS; column += 1) {
      // Rows drift at different speeds, so the field never repeats visibly.
      const noise = seededRandom(row * 131 + column * 7 + frame * (1 + (row % 3)))
      if (noise > 0.965) {
        line += SHIMMER_GLYPHS[Math.floor(seededRandom(column * 17 + frame + row) * SHIMMER_GLYPHS.length)] ?? '.'
      } else {
        line += ' '
      }
    }
    rows.push(line)
  }
  return rows.join('\n')
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(query.matches)
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }, [])
  return reduced
}
