/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './src/**/*.{html,ts}',
  ],
  theme: {
    extend: {
      colors: {
        // Modo Claro
        // Tokens de marca únicos para claro y oscuro.
        // `crimson` se mantiene como alias heredado para no romper clases existentes,
        // pero apunta al mismo acento (no se usa como color de marca en secciones).
        primary: {
          DEFAULT: '#2563EB', // Azul
          light: '#3B82F6',
          dark: '#1D4ED8',
        },
        accent: {
          DEFAULT: '#06B6D4', // Cian
          light: '#22D3EE',
          dark: '#0891B2',
        },
        crimson: {
          DEFAULT: '#2563EB',
          light: '#3B82F6',
          dark: '#1D4ED8',
        },
        surface: '#F8FAFC', // Fondo alterno de sección en modo claro
        darkbg: {
          DEFAULT: '#0B1120',
          card: '#111827',
          surface: '#1F2937',
        },
        // Landing (solo modo oscuro). Namespace propio: no altera los tokens
        // compartidos que usan /erp y /cotizador.
        landing: {
          bg: '#0F0A1A',
          surface: '#1A1228',
          'surface-2': '#221838',
          border: '#34264D',
          text: '#F1ECFA',
          muted: '#B4A7CC',
          accent: '#A78BFA',
          'accent-hover': '#BBA3FF',
          btn: '#7C3AED',
          'btn-hover': '#6D28D9',
          warn: '#F0B44C',
        },
        // Tokens del ERP (F4-01, PLAN_REFORMA_ERP §6.1). Valores definidos como
        // variables CSS bajo `.erp-theme` (claro) y `html.dark .erp-theme` (oscuro).
        // Namespace propio: no altera landing ni cotizador.
        erp: {
          bg: 'rgb(var(--erp-bg) / <alpha-value>)',
          surface: 'rgb(var(--erp-surface) / <alpha-value>)',
          'surface-muted': 'rgb(var(--erp-surface-muted) / <alpha-value>)',
          line: 'rgb(var(--erp-line) / <alpha-value>)',
          text: 'rgb(var(--erp-text) / <alpha-value>)',
          'text-muted': 'rgb(var(--erp-text-muted) / <alpha-value>)',
          action: 'rgb(var(--erp-action) / <alpha-value>)',
          'action-hover': 'rgb(var(--erp-action-hover) / <alpha-value>)',
          'action-text': 'rgb(var(--erp-action-text) / <alpha-value>)',
          'control-border': 'rgb(var(--erp-control-border) / <alpha-value>)',
          success: 'rgb(var(--erp-success) / <alpha-value>)',
          warning: 'rgb(var(--erp-warning) / <alpha-value>)',
          danger: 'rgb(var(--erp-danger) / <alpha-value>)',
        },
      },
      borderRadius: {
        'erp-control': '6px',
        'erp-surface': '10px',
      },
      boxShadow: {
        'erp-dialog': '0 10px 30px rgb(0 0 0 / 0.25)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
        'landing-display': ['"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        'landing-body': ['"Public Sans"', 'system-ui', 'sans-serif'],
      },
      spacing: {
        'landing-section': '6rem',
        'landing-gutter': '2rem',
        'landing-stack': '1.25rem',
        'landing-stack-lg': '2.5rem',
        'landing-stack-xl': '4rem',
      },
      animation: {
        'fade-in': 'fadeIn 0.6s ease-out',
        'slide-up': 'slideUp 0.5s ease-out',
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
      keyframes: {
        fadeIn: {
          '0%':   { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideUp: {
          '0%':   { opacity: '0', transform: 'translateY(20px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [
    require('@tailwindcss/forms'),
  ],
};
