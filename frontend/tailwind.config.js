/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // A Bengaluru palette: monsoon-night ink, gulmohar saffron, jacaranda
        // violet, Namma Metro green, and the blue of a pre-rain sky.
        ink: { 980: '#060a14', 950: '#080d1a', 900: '#0d1424', 800: '#141d33', 700: '#1d2845' },
        saffron: { 300: '#ffd48a', 400: '#ffb020', 500: '#f59a0b', 600: '#d07c06' },
        jacaranda: { 300: '#c4b5fd', 400: '#a78bfa', 500: '#8b5cf6', 600: '#7c3aed' },
        metro: { 300: '#6ee7b7', 400: '#34d399', 500: '#10b981', 600: '#059669' },
        rain: { 300: '#93c5fd', 400: '#60a5fa', 500: '#3b82f6', 600: '#2563eb' },
        brick: { 300: '#fda4a4', 400: '#f87171', 500: '#ef4444' },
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
