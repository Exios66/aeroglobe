import { useId } from 'react';
import { altitudeCss } from '../../theme/altitude';

/** The AeroGlobe mark: an aircraft climbing away from the horizon at dusk. Same drawing as favicon.svg. */
export function Mark({ size = 34, className }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 32 32" fill="none" className={className}>
      <linearGradient id={id} x1="2" y1="0" x2="30" y2="0" gradientUnits="userSpaceOnUse">
        <stop stopColor={altitudeCss(0)} />
        <stop offset="0.35" stopColor={altitudeCss(8_000)} />
        <stop offset="0.65" stopColor={altitudeCss(18_000)} />
        <stop offset="1" stopColor={altitudeCss(28_000)} />
      </linearGradient>
      <path d="M2.5 27.5C10.5 19.8 21.5 19.8 29.5 27.5" stroke={`url(#${id})`} strokeWidth="3" strokeLinecap="round" />
      <path
        d="M24.8 3.6c-1-.9-2.7-.2-3.7.8l-3.5 3.5L7.9 5.5 6.2 7.2l7.5 4.6-3.2 3.3-2.9-.4-1.3 1.3 3.6 1.7 1.8 3.6 1.3-1.3-.4-2.9 3.3-3.2 4.6 7.5 1.7-1.7-2.4-9.7 3.5-3.5c1-1 1.8-2.6 1-3.4Z"
        fill="currentColor"
      />
    </svg>
  );
}
