import { useId } from 'react';
import type { GlobeStyle } from '../../store';

/** North and South America and West Africa, simplified to a few strokes at 64 px. */
const LAND = 'M9 13c6-6 14-7 18-3l-2 5 5 2-3 6-6 2-2 5 4 3 4 0-1 3 7 3 6 5-2 6-5 4-3 7-3 1-2-9-4-6 1-5-6-5-6-8-3-9Z'
  + 'M48 24l9-3 8 4v18l-6 3-3-7-7-2-4-6Z';

const STYLES: Record<GlobeStyle, { sea: string; land: string; line: string; lineWidth: number }> = {
  satellite: { sea: '#12305c', land: '#5d7048', line: 'none', lineWidth: 0 },
  chart: { sea: '#0f1740', land: '#1d2a66', line: '#a4b5f0', lineWidth: 1 },
  street: { sea: '#aad3df', land: '#f2efe9', line: '#c9b8c9', lineWidth: 0.8 },
};

/** Towns on the dark side, for the photographic style. */
const LIGHTS = ['20 21', '24 18', '28 24', '26 47', '30 52', '33 44', '54 27', '58 33'];

/** A small drawing of what each globe style looks like. */
export function GlobePreview({ globeStyle }: { globeStyle: GlobeStyle }) {
  const id = useId().replace(/:/g, '');
  const { sea, land, line, lineWidth } = STYLES[globeStyle];
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" className="h-16 w-16">
      <defs>
        <clipPath id={`${id}-disc`}><circle cx="32" cy="32" r="30" /></clipPath>
        <linearGradient id={`${id}-shade`} x1="0.85" y1="0.15" x2="0.15" y2="0.85">
          <stop offset="0.42" stopColor="#050818" stopOpacity="0" />
          <stop offset="0.68" stopColor="#050818" stopOpacity="0.86" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${id}-disc)`}>
        <rect width="64" height="64" fill={sea} />
        {globeStyle === 'chart' && (
          <path d="M2 32h60M6 17h52M6 47h52M32 2v60M16 4q-8 28 0 56M48 4q8 28 0 56" fill="none" stroke="#a4b5f0" strokeOpacity="0.28" strokeWidth="0.7" />
        )}
        <path d={LAND} fill={land} stroke={line} strokeWidth={lineWidth} strokeLinejoin="round" />
        {globeStyle === 'street' && (
          <path d="M12 16l16 8M20 12l4 20 12 14M27 46l10 2M50 26l14 12M60 22l-8 14" fill="none" stroke="#e39a3c" strokeWidth="1.1" />
        )}
        {globeStyle === 'satellite' && (
          <>
            <rect width="64" height="64" fill={`url(#${id}-shade)`} />
            {LIGHTS.map((at) => {
              const [x, y] = at.split(' ').map(Number);
              return x + (64 - y) > 58 ? null : <circle key={at} cx={x} cy={y} r="1" fill="#ffd48a" />;
            })}
          </>
        )}
      </g>
      <circle cx="32" cy="32" r="30" fill="none" stroke="rgb(var(--line))" strokeOpacity="0.4" />
    </svg>
  );
}
