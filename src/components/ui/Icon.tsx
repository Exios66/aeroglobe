/** One 24 px line set, drawn for this app. Icons are always decorative: name the control itself. */
const PATHS = {
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.8-1.7L20 20',
  traffic: 'M4 6h10M4 12h16M4 18h7M18 4l3 2-3 2M15 16l3 2-3 2',
  filters: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  display: 'M12 3a9 9 0 1 0 0 18V3ZM12 3a9 9 0 0 1 0 18M12 7.5h7.5M12 12h9M12 16.5h7.5',
  logbook: 'M6 4h12v16H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 4v16M11.5 9h3.5M11.5 13h3.5',
  tour: 'M4 18c4 0 3-6 8-6s4-6 8-6M4 18h.01M20 6h.01M12 12h.01',
  share: 'M12 15V4M8.5 7.5 12 4l3.5 3.5M6 12v7h12v-7',
  close: 'M6 6l12 12M18 6 6 18',
  play: 'M8 5.5v13l10-6.5Z',
  pause: 'M8.5 5.5v13M15.5 5.5v13',
  latest: 'M6 6v12l8-6ZM17.5 6v12',
  loop: 'M17 4l3 3-3 3M20 7H8a4 4 0 0 0-4 4v1M7 20l-3-3 3-3M4 17h12a4 4 0 0 0 4-4v-1',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  globe: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 20.5c2.1 0 3.8-3.8 3.8-8.5S14.1 3.5 12 3.5 8.2 7.3 8.2 12s1.7 8.5 3.8 8.5ZM3.5 12h17',
  north: 'M12 3l5 17-5-4-5 4Z',
  back: 'M14.5 6l-6 6 6 6',
  forward: 'M9.5 6l6 6-6 6',
  plane: 'M12 3c-1 0-1.6 1.6-1.6 3.4v3.4L3 14v2l7.4-2v4L8 19.8V21l4-1 4 1v-1.2L13.6 18v-4L21 16v-2l-7.4-4.2V6.4C13.6 4.6 13 3 12 3Z',
  place: 'M12 21c4-4.6 6.5-7.9 6.5-11a6.5 6.5 0 0 0-13 0c0 3.1 2.5 6.4 6.5 11ZM12 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  external: 'M13 5h6v6M19 5l-9 9M17 14v5H5V7h5',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  const solid = name === 'play' || name === 'plane' || name === 'north';
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={solid ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={solid ? 0 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
