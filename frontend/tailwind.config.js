/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#07070a',
          900: '#0d0d12',
          850: '#13131a',
          800: '#1a1a24',
          700: '#262634',
        },
        hanko: {
          400: '#ff6b78',
          500: '#ff4757',
          600: '#e03546',
        },
        paper: {
          100: '#f5f3ee',
          200: '#d8d4cb',
          400: '#9a958c',
          600: '#64605a',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Noto Sans JP"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
}
