import type { Config } from 'tailwindcss';

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        space: token('space'),
        panel: token('panel'),
        raised: token('raised'),
        line: token('line'),
        ink: token('ink'),
        muted: token('muted'),
        accent: token('accent'),
        'on-accent': token('on-accent'),
        recorded: token('recorded'),
        projected: token('projected'),
        danger: token('danger'),
      },
      spacing: {
        rail: 'var(--rail)',
        dock: 'var(--dock)',
      },
      borderRadius: {
        control: '5px',
      },
    },
  },
  plugins: [],
} satisfies Config;
