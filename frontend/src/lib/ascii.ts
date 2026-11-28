// ASCII helpers for the live parts of the interface: the waveform that moves
// while someone is speaking, and the bar meters on the dashboard. The page
// backdrop is generated separately in components/AsciiBackdrop.tsx.

const BAR_GLYPHS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']

/**
 * A live ASCII level meter, e.g. "▂▅█▇▃▁".
 *
 * @param level  input level, 0 to 1
 * @param width  number of columns
 * @param seed   advances each frame so the bars move rather than pulsing flat
 */
export function asciiMeter(level: number, width = 28, seed = 0): string {
  const columns: string[] = []
  for (let i = 0; i < width; i += 1) {
    // A standing-wave envelope keeps the middle louder than the edges, which
    // reads like a voice waveform instead of a random bar chart.
    const envelope = Math.sin((i / (width - 1)) * Math.PI)
    const wobble = 0.5 + 0.5 * Math.sin(i * 0.9 + seed * 0.35)
    const value = Math.max(0, Math.min(1, level * envelope * (0.55 + 0.75 * wobble)))
    columns.push(BAR_GLYPHS[Math.round(value * (BAR_GLYPHS.length - 1))] ?? BAR_GLYPHS[0])
  }
  return columns.join('')
}

/** A horizontal rule of box-drawing characters: "──────╴". */
export function rule(width = 48, glyph = '─'): string {
  return glyph.repeat(Math.max(0, width))
}

/** A small sparkline for dashboard counts. */
export function sparkbar(value: number, max: number, width = 14): string {
  if (max <= 0) return '░'.repeat(width)
  const filled = Math.round((value / max) * width)
  return '█'.repeat(Math.max(0, filled)) + '░'.repeat(Math.max(0, width - filled))
}

/** Deterministic pseudo-random in [0, 1). Keeps the shimmer reproducible. */
export function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** Characters the backdrop shimmer swaps in, from faint to dense. */
export const SHIMMER_GLYPHS = ['.', ':', '·', '+', '*', '°', '˙', '¨']
