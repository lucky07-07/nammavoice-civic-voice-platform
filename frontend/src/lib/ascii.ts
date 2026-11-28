// ASCII art and text-grid helpers.
//
// NammaVoice is a terminal-flavoured civic console: the chrome is drawn with
// box-drawing characters and the page sits on a Bengaluru skyline rendered in
// ASCII. The art is decorative only, so every component that uses it hides it
// from assistive technology.

/**
 * Bengaluru skyline, left to right: a gulmohar tree, the Kempegowda tower,
 * Vidhana Soudha with its dome at the centre, the UB City tower, and the
 * Namma Metro viaduct carrying a train across the foreground.
 */
export const BENGALURU_SKYLINE = String.raw`
                                                           .-"""-.
                                                          /       \
                                              .           | .---. |           .
          _                                  ( )          |/     \|          ( )
        _(_)_                                 Y          _|  (*)  |_          Y
      _(_)@(_)_          .---.                |         / |       | \         |
     (_)@(_)@(_)        /|   |\              _|_       /  '._____.'  \       _|_
       (_)@(_)         / |   | \            |###|     /_______________\     |###|
         |||          /__|___|__\       ____|###|____ |  _  _  _  _  | ____|###|____
         |||          |##|###|##|      |####|###|####|| |_||_||_||_| ||####|###|####|
    _____|||_____     |##|###|##|      |####|###|####|'---------------'|####|###|####|
   |#############|    |##|###|##|   ___|####|###|####|_______________|####|###|####|___
   |##|#####|####|    |##|###|##|  |###|####|###|####|##|VIDHANA SOUDHA|##|####|###|####|
   |##|#####|####|    |##|###|##|  |###|####|###|####|##|##|#####|##|##|##|####|###|####|
===========================================================================================
  ___     _______________________________________________________________________     ___
 /   |   |  ___   ___   ___   ___  |  ___   ___   ___   ___  |  ___   ___   ___  |   |   \
|  o |===| |   | |   | |   | |   | | |   | |   | |   | |   | | |   | |   | |   | |===| o  |
 \___|   |_|___|_|___|_|___|_|___|_|_|___|_|___|_|___|_|___|_|_|___|_|___|_|___|_|   |___/
   O O    //                     NAMMA  METRO                               \\       O O
==========||===============================================================||==============
          ||                                                               ||
`

/** A compact auto-rickshaw, used as a small flourish in empty states. */
export const AUTO_RICKSHAW = String.raw`
       _______
     /|  ___  |\
    | | |   | | |
    |_|_|___|_|_|
      (o)   (o)
`

/** Block letters for the wordmark in the header. */
export const WORDMARK = String.raw`
 _  _   _   __  __ __  __   _
| \| | /_\ |  \/  |  \/  | /_\
| .  |/ _ \| |\/| | |\/| |/ _ \
|_|\_/_/ \_\_|  |_|_|  |_/_/ \_\
`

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
