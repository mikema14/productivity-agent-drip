/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      screens: {
        // Now screen: the aside narrows and the focus block's right column wraps below this
        wide: '1000px',
        // Running card: the countdown column grows to the mockup's 470px
        xwide: '1280px',
      },
      fontFamily: {
        display: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Menlo', 'monospace'],
        condensed: ['Barlow Condensed', 'JetBrains Mono', 'sans-serif'],
      },
      letterSpacing: {
        label: '1.5px',
      },
      colors: {
        // All from CSS variables (src/theme/appTokens.css): light and dark per macOS. tokens.js stays for the overlay window.
        drip: {
          bg: 'rgb(var(--drip-bg) / <alpha-value>)',
          surface: 'rgb(var(--drip-surface) / <alpha-value>)',
          elevated: 'rgb(var(--drip-elevated) / <alpha-value>)',
          border: 'rgb(var(--drip-border) / <alpha-value>)',
          ghost: 'rgb(var(--drip-ghost) / <alpha-value>)',
        },
        // Amber: only for a running timer (darker in the light set)
        focus: {
          DEFAULT: 'rgb(var(--drip-focus) / <alpha-value>)',
          light: 'rgb(var(--drip-focus-light) / <alpha-value>)',
          bright: 'rgb(var(--drip-focus-bright) / <alpha-value>)',
          dark: 'rgb(var(--drip-focus-dark) / <alpha-value>)',
          shadow: 'rgb(var(--drip-focus-shadow) / <alpha-value>)',
          glow: 'rgb(var(--drip-focus) / 0.15)',
          muted: 'rgb(var(--drip-focus) / 0.1)',
        },
        break: {
          DEFAULT: 'rgb(var(--drip-break) / <alpha-value>)',
          light: 'rgb(var(--drip-break-light) / <alpha-value>)',
          dark: 'rgb(var(--drip-break-dark) / <alpha-value>)',
          glow: 'rgb(var(--drip-break) / 0.15)',
          muted: 'rgb(var(--drip-break) / 0.1)',
        },
        idle: {
          DEFAULT: '#64748b',
        },
        // Semantic error red; KeyButton danger / TaskCard Delete / Review row errors
        alert: {
          DEFAULT: 'rgb(var(--drip-alert) / <alpha-value>)',
          light: 'rgb(var(--drip-alert-light) / <alpha-value>)',
        },
        // The Agenda's violet-blue: selection, focus ring, links; `accent-tx` for text on the surfaces
        accent: {
          DEFAULT: 'rgb(var(--drip-accent) / <alpha-value>)',
          tx: 'rgb(var(--drip-accent-tx) / <alpha-value>)',
        },
        // Text on a coloured fill (list colour, accent), and the dimmed layer behind a modal
        on: 'rgb(var(--drip-on) / <alpha-value>)',
        scrim: 'rgb(var(--drip-scrim) / <alpha-value>)',
        txt: {
          primary: 'rgb(var(--txt-primary) / <alpha-value>)',
          secondary: 'rgb(var(--txt-secondary) / <alpha-value>)',
          muted: 'rgb(var(--txt-muted) / <alpha-value>)',
          dim: 'rgb(var(--txt-dim) / <alpha-value>)',
        },
      },
      boxShadow: {
        'glow-focus': '0 0 40px rgba(245, 158, 11, 0.15), 0 0 80px rgba(245, 158, 11, 0.05)',
        'glow-break': '0 0 40px rgba(52, 211, 153, 0.15), 0 0 80px rgba(52, 211, 153, 0.05)',
        'glow-idle': '0 0 40px rgba(100, 116, 139, 0.1)',
        'glass': '0 8px 32px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.03)',
        'glass-sm': '0 4px 16px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.03)',
        // Physical keycap buttons and the 4px LED squares of the Now screen
        'key-amber': '0 3px 0 rgb(var(--drip-focus-shadow)), inset 0 1px 0 rgba(255,255,255,0.35)',
        'key-dark': '0 3px 0 #000',
        // Solid light keycap (PAUSE / RESUME in the calm running state)
        'key-light': '0 3px 0 rgb(var(--txt-dim))',
        'key-sm': '0 2px 0 #000',
        'led': '0 0 5px rgb(var(--drip-focus) / 0.8)',
      },
      animation: {
        'glow-breathe': 'glow-breathe 4s ease-in-out infinite',
        'fade-in': 'fade-in 0.3s ease-out',
        'fade-in-up': 'fade-in-up 0.4s ease-out',
        'scale-in': 'scale-in 0.3s ease-out',
      },
      keyframes: {
        'glow-breathe': {
          '0%, 100%': { opacity: '0.6', transform: 'scale(1)' },
          '50%': { opacity: '1', transform: 'scale(1.05)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'fade-in-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.95)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
      gridTemplateColumns: {
        '15': 'repeat(15, minmax(0, 1fr))',
      },
    },
  },
  plugins: [],
}
