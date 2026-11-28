import { useEffect, useMemo, useState } from 'react'

/**
 * The page backdrop: Vidhana Soudha at night, seen along its colonnade, with
 * the floodlit shafts reflected in the wet plaza, rendered as an ASCII
 * luminance field.
 *
 * The scene is computed rather than photographed. A luminance function
 * describes the receding columns, the roofline running back with them, the
 * dome over the central bay, the pool of light at each column base and the
 * broken reflection below. Each grid cell then picks a character by
 * brightness and a colour from a night ramp: indigo in shadow, periwinkle
 * through the mid tones, sodium-lamp cream in the hot cores.
 *
 * Generating it keeps stock imagery out of the repository and lets the art
 * resample at any size. It is drawn once, never animated, and hidden from
 * assistive technology: it is atmosphere, not information.
 */

// Faint to dense.
const RAMP = ' .·:-=+ox0X8@'

// Night ramp, dark to hot. The last two are the sodium-lamp highlights.
const COLOURS = [
  '#070c1e',
  '#0e1735',
  '#141f4a',
  '#1c2a60',
  '#273877',
  '#364b94',
  '#4a5fb0',
  '#6076c6',
  '#8b9bd8',
  '#bac3e9',
  '#e3d3a4',
  '#f6ebc6',
] as const

const COLUMNS = 260
const ROWS = 100
const COLUMN_COUNT = 9
const HORIZON = 0.76

interface Cell {
  glyph: string
  tone: number
}

/** One column of the colonnade, placed in perspective. */
interface Shaft {
  centre: number
  halfWidth: number
  top: number
  bottom: number
  /** Dimmer the further back it stands. */
  falloff: number
}

const SHAFTS: Shaft[] = Array.from({ length: COLUMN_COUNT }, (_, i) => {
  // Spacing compresses towards the right, the way a receding row does, but
  // gently: the colonnade has to stay readable across the left of the frame
  // rather than collapsing into one edge.
  const t = 1 - Math.exp(-i * 0.26)
  return {
    centre: 0.03 + t * 0.95,
    halfWidth: 0.046 * Math.exp(-i * 0.16),
    top: 0.12 + i * 0.022,
    bottom: HORIZON - 0.02 - i * 0.009,
    falloff: Math.exp(-i * 0.1),
  }
})

function hash(x: number): number {
  const value = Math.sin(x * 127.1 + 311.7) * 43758.5453
  return value - Math.floor(value)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Brightness of the architecture at (u, v), both 0 to 1, v downwards. */
function building(u: number, v: number): number {
  let light = 0

  for (const shaft of SHAFTS) {
    const across = (u - shaft.centre) / shaft.halfWidth
    if (Math.abs(across) <= 1 && v >= shaft.top && v <= shaft.bottom) {
      // Floodlights stand at the foot of each column, so a shaft brightens as
      // it descends and dims again towards the capital.
      const height = (v - shaft.top) / (shaft.bottom - shaft.top)
      const upLight = Math.exp(-(((height - 0.86) / 0.42) ** 2))
      const fluting = 0.8 + 0.2 * Math.cos(across * Math.PI * 4)
      // The shaft is round, so its edges roll into shadow.
      const roundness = 0.45 + 0.55 * Math.sqrt(Math.max(0, 1 - across * across))
      let value = (0.14 + 1.05 * upLight) * fluting * roundness * shaft.falloff
      if (height < 0.06 || height > 0.95) value *= 1.3 // capital and base
      light = Math.max(light, value)
    }

    // The pool of light the floodlight throws onto the plinth.
    const pool = Math.exp(
      -(((u - shaft.centre) / (shaft.halfWidth * 0.8)) ** 2) - (((v - shaft.bottom) / 0.016) ** 2),
    )
    const halo = Math.exp(
      -(((u - shaft.centre) / (shaft.halfWidth * 2.4)) ** 2) - (((v - shaft.bottom) / 0.06) ** 2),
    )
    light += (pool * 0.6 + halo * 0.18) * shaft.falloff
  }

  // --- Entablature, running back with the columns ----------------------
  const roofline = 0.12 + (u / 0.82) * 0.22
  if (v < roofline && v > roofline - 0.055 && u < 0.84) {
    const dentils = 0.4 + 0.16 * Math.cos(u * 190)
    light = Math.max(light, dentils * (1 - smoothstep(0.45, 0.9, u)))
  }
  // The dark mass of the roof above it.
  if (v < roofline - 0.05 && v > roofline - 0.16 && u < 0.8) {
    light = Math.max(light, 0.1 * (1 - smoothstep(0.3, 0.85, u)))
  }

  // --- Dome over the central bay ---------------------------------------
  const domeX = (u - 0.17) / 0.13
  const domeY = (v - 0.075) / 0.07
  const dome = domeX * domeX + domeY * domeY
  if (dome < 1 && v < 0.08) {
    const shade = 0.5 + 0.5 * Math.max(0, 0.55 - domeX * 0.45)
    const ribs = 0.85 + 0.15 * Math.cos(domeX * Math.PI * 4)
    light = Math.max(light, (0.3 + 0.26 * (1 - dome)) * shade * ribs)
  }
  if (Math.abs(u - 0.17) < 0.108 && v > 0.072 && v < 0.115) {
    light = Math.max(light, 0.34 + 0.08 * Math.cos((u - 0.17) * 110))
  }
  if (Math.abs(u - 0.17) < 0.003 && v > 0.012 && v < 0.035) light = Math.max(light, 0.55)

  // --- Plinth and steps -------------------------------------------------
  if (v > HORIZON - 0.05 && v <= HORIZON) {
    const step = Math.floor((v - (HORIZON - 0.05)) * 120)
    light = Math.max(light, (0.26 + 0.14 * (step % 2)) * (1 - smoothstep(0.6, 1, u)))
  }

  // --- Atmosphere --------------------------------------------------------
  // The scene dissolves into night to the right and at the top, which leaves
  // the interface a quiet place to sit.
  light *= 1 - smoothstep(0.66, 1.0, u)
  light *= 0.42 + 0.58 * smoothstep(0, 0.16, v)
  light += (hash(u * 977 + v * 311) - 0.5) * 0.045
  return Math.max(0, Math.min(1.3, light))
}

/** The whole frame: architecture above the plaza, its reflection below. */
function luminance(u: number, v: number): number {
  if (v <= HORIZON) return building(u, v)

  const depth = v - HORIZON
  // Wet stone mirrors the shafts, rippled and fading fast.
  const ripple = 0.016 * Math.sin(v * 70 + u * 11) + 0.007 * Math.sin(v * 180 + u * 3)
  const reflected = building(u + ripple, HORIZON - depth * 1.25)
  const fade = Math.exp(-depth * 5.0)
  // Horizontal streaking, as light smears across a wet surface.
  const streak = 0.75 + 0.45 * hash(Math.floor(v * ROWS) * 37.1)
  return reflected * 0.5 * fade * streak
}

function buildScene(): Cell[][] {
  const grid: Cell[][] = []
  for (let row = 0; row < ROWS; row += 1) {
    const cells: Cell[] = []
    const v = row / ROWS
    for (let column = 0; column < COLUMNS; column += 1) {
      const level = Math.min(1, luminance(column / COLUMNS, v))
      cells.push({
        glyph: RAMP[Math.min(RAMP.length - 1, Math.round(level * (RAMP.length - 1)))] ?? ' ',
        tone: Math.min(COLOURS.length - 1, Math.round(level * (COLOURS.length - 1))),
      })
    }
    grid.push(cells)
  }
  return grid
}

/** Merge neighbouring cells of the same tone so a row is a few spans. */
function rowToSpans(cells: Cell[]): Array<{ text: string; tone: number }> {
  const spans: Array<{ text: string; tone: number }> = []
  let current = { text: '', tone: cells[0]?.tone ?? 0 }
  for (const cell of cells) {
    if (cell.tone === current.tone) current.text += cell.glyph
    else {
      if (current.text) spans.push(current)
      current = { text: cell.glyph, tone: cell.tone }
    }
  }
  if (current.text) spans.push(current)
  return spans
}

export default function AsciiBackdrop() {
  const scene = useMemo(buildScene, [])
  const [narrow, setNarrow] = useState(false)

  useEffect(() => {
    const query = window.matchMedia('(max-width: 768px)')
    setNarrow(query.matches)
    const listener = (event: MediaQueryListEvent) => setNarrow(event.matches)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }, [])

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-ink-980">
      <pre
        className="absolute bottom-0 left-0 m-0 select-none whitespace-pre font-mono leading-none tracking-[0.015em]"
        style={{
          // Sized by height, so the whole frame always fits: the rows fill the
          // viewport and the empty night on the right runs off the edge.
          fontSize: narrow ? '1.1vh' : `${100 / ROWS}vh`,
          opacity: narrow ? 0.4 : 0.92,
        }}
      >
        {scene.map((cells, index) => (
          <div key={index}>
            {rowToSpans(cells).map((span, spanIndex) => (
              <span key={spanIndex} style={{ color: COLOURS[span.tone] }}>
                {span.text}
              </span>
            ))}
          </div>
        ))}
      </pre>

      {/* The art sits at the left, so the veil is lightest over it and
          heaviest where the interface has to stay readable. */}
      <div className="absolute inset-0 bg-[linear-gradient(100deg,rgba(4,6,14,0.06)_0%,rgba(4,6,14,0.22)_26%,rgba(4,6,14,0.66)_52%,rgba(4,6,14,0.88)_78%,rgba(4,6,14,0.92)_100%)]" />
      <div className="absolute inset-x-0 top-0 h-32 bg-[linear-gradient(180deg,rgba(4,6,14,0.92)_0%,rgba(4,6,14,0)_100%)]" />
    </div>
  )
}
