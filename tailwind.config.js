/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Manrope', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        canvas: 'rgb(var(--c-canvas) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        surface2: 'rgb(var(--c-surface-2) / <alpha-value>)',
        surface3: 'rgb(var(--c-surface-3) / <alpha-value>)',
        ink: 'rgb(var(--c-ink) / <alpha-value>)',
        ink2: 'rgb(var(--c-ink-2) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        faint: 'rgb(var(--c-faint) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',
        line2: 'rgb(var(--c-line-2) / <alpha-value>)',
        scrim: 'rgb(var(--c-scrim) / <alpha-value>)',
        forest: {
          DEFAULT: 'rgb(var(--c-forest) / <alpha-value>)',
          deep: 'rgb(var(--c-forest-2) / <alpha-value>)',
          ink: 'rgb(var(--c-forest-ink) / <alpha-value>)',
        },
        primary: {
          DEFAULT: 'rgb(var(--c-primary) / <alpha-value>)',
          hover: 'rgb(var(--c-primary-hover) / <alpha-value>)',
          ink: 'rgb(var(--c-primary-ink) / <alpha-value>)',
          soft: 'rgb(var(--c-primary-soft) / <alpha-value>)',
          soft2: 'rgb(var(--c-primary-soft-2) / <alpha-value>)',
          text: 'rgb(var(--c-primary-text) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'rgb(var(--c-success) / <alpha-value>)',
          soft: 'rgb(var(--c-success-soft) / <alpha-value>)',
          text: 'rgb(var(--c-success-text) / <alpha-value>)',
          line: 'rgb(var(--c-success-line) / <alpha-value>)',
        },
        warn: {
          DEFAULT: 'rgb(var(--c-warn) / <alpha-value>)',
          soft: 'rgb(var(--c-warn-soft) / <alpha-value>)',
          text: 'rgb(var(--c-warn-text) / <alpha-value>)',
          line: 'rgb(var(--c-warn-line) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'rgb(var(--c-danger) / <alpha-value>)',
          soft: 'rgb(var(--c-danger-soft) / <alpha-value>)',
          text: 'rgb(var(--c-danger-text) / <alpha-value>)',
          line: 'rgb(var(--c-danger-line) / <alpha-value>)',
          solid: 'rgb(var(--c-danger-solid) / <alpha-value>)',
          'solid-ink': 'rgb(var(--c-danger-solid-ink) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'rgb(var(--c-info) / <alpha-value>)',
          soft: 'rgb(var(--c-info-soft) / <alpha-value>)',
          text: 'rgb(var(--c-info-text) / <alpha-value>)',
          line: 'rgb(var(--c-info-line) / <alpha-value>)',
        },
        protein: {
          DEFAULT: 'rgb(var(--c-protein) / <alpha-value>)',
          soft: 'rgb(var(--c-protein-soft) / <alpha-value>)',
        },
        carbs: {
          DEFAULT: 'rgb(var(--c-carbs) / <alpha-value>)',
          soft: 'rgb(var(--c-carbs-soft) / <alpha-value>)',
        },
        fat: {
          DEFAULT: 'rgb(var(--c-fat) / <alpha-value>)',
          soft: 'rgb(var(--c-fat-soft) / <alpha-value>)',
        },
        water: {
          DEFAULT: 'rgb(var(--c-water) / <alpha-value>)',
          soft: 'rgb(var(--c-water-soft) / <alpha-value>)',
        },
        sleep: {
          DEFAULT: 'rgb(var(--c-sleep) / <alpha-value>)',
          soft: 'rgb(var(--c-sleep-soft) / <alpha-value>)',
        },
        fiber: {
          DEFAULT: 'rgb(var(--c-fiber) / <alpha-value>)',
          soft: 'rgb(var(--c-fiber-soft) / <alpha-value>)',
        },
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        soft: 'var(--shadow-soft)',
        float: 'var(--shadow-float)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
    },
  },
  plugins: [],
};
