/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Lalbagh in the morning: lime-washed paper, glasshouse iron, leaf and
        // lawn, gulmohar clay, jacaranda. Light, warm, and quiet enough that
        // the ASCII drawing behind the page can be read as a drawing.
        canvas: {
          DEFAULT: '#f6f2e7',
          tint: '#efe9da',
          sink: '#e7e0cd',
          edge: '#d9d1ba',
          line: '#c6bda3',
        },
        // faint was #8d8c7c, which is 3.2:1 on paper — under the 4.5:1 that
        // small text needs. Darkened until it passes.
        ink: { DEFAULT: '#23281f', muted: '#5f6355', faint: '#6f6e5d' },
        leaf: { 100: '#86a877', 200: '#5c8552', 300: '#44683d', 400: '#31512d', 700: '#b9cbaa' },
        clay: { DEFAULT: '#b2543a', dim: '#d99a84' },
        jacaranda: { DEFAULT: '#7d6aa8', dim: '#b9aed2' },
      },
      fontFamily: {
        sans: [
          'Inter',
          'Segoe UI',
          'Noto Sans Kannada',
          'Noto Sans Telugu',
          'Noto Sans Devanagari',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          'JetBrains Mono',
          'IBM Plex Mono',
          'Consolas',
          'Noto Sans Kannada',
          'Noto Sans Telugu',
          'monospace',
        ],
      },
      keyframes: {
        pulsering: { '0%': { transform: 'scale(1)', opacity: '0.6' }, '100%': { transform: 'scale(2.1)', opacity: '0' } },
        risein: { '0%': { opacity: '0', transform: 'translateY(6px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
        blink: { '0%, 49%': { opacity: '1' }, '50%, 100%': { opacity: '0' } },
        scan: { '0%': { transform: 'translateY(-100%)' }, '100%': { transform: 'translateY(100%)' } },
      },
      animation: {
        pulsering: 'pulsering 1.8s ease-out infinite',
        risein: 'risein 0.25s ease-out both',
        blink: 'blink 1.1s step-end infinite',
        scan: 'scan 7s linear infinite',
      },
    },
  },
  plugins: [],
}
