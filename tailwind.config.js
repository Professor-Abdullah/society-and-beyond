/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: { DEFAULT: '#0B1F3A', dark: '#0A1930', secondary: '#243B5A' },
        surface: '#F1F5F9',
        slatetext: '#475569',
        line: '#E2E8F0',
      },
      fontFamily: {
        serif: ['"Libre Baskerville"', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,31,58,0.06), 0 4px 12px rgba(11,31,58,0.05)',
      },
    },
  },
  plugins: [],
};
