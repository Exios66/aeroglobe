import { useId, useRef } from 'react';
import type { FlightSample } from '../../sim/fleet';
import { headingDelta } from '../../sim/geodesy';
import { useSettingsStore } from '../../store';
import { altitudeCss } from '../../theme/altitude';
import { altitudeQuantity, climbQuantity, compassPoint, speedQuantity, type Quantity } from '../../utils/format';
import { metersToFeet } from '../../utils/geo';
import { ALTITUDE_TONE } from '../ui/altitudeTone';

const WIDTH = 312;
const HEIGHT = 150;
const CX = WIDTH / 2;
const CY = 158;
const RADIUS = 140;
const POINTS = ['N', '30', '60', 'E', '120', '150', 'S', '210', '240', 'W', '300', '330'];

/** Seen from behind, wings level: fin, fuselage, tailplane, swept wings and two engines. */
const AIRFRAME = 'M0-27l2.200 11.500a8 8 0 0 1 5.600 5.700L58-3.200v1.800L7.900 3.600A8 8 0 0 1-7.900 3.600L-58-1.400v-1.800L-7.800-9.800a8 8 0 0 1 5.600-5.700Z'
  + 'M-18-17.500 0-15.500 18-17.500v1.400L0-13-18-16.100Z'
  + 'M-25 3.800a4.300 4.300 0 1 0 .01 0ZM25 3.800a4.300 4.300 0 1 0 .01 0Z';

/** Keeps turning the short way round, so passing north does not spin the rose backwards. */
function useUnwrapped(degrees: number): number {
  const shown = useRef(degrees);
  shown.current += headingDelta(shown.current, degrees);
  return shown.current;
}

function Compass({ sample, color }: { sample: FlightSample; color: string }) {
  const id = useId().replace(/:/g, '');
  const turn = useUnwrapped(sample.headingDeg);
  const heading = ((Math.round(sample.headingDeg) % 360) + 360) % 360;
  const bank = Math.round(sample.bankDeg);
  const banking = Math.abs(bank) < 1 ? 'Wings level' : `Banked ${Math.abs(bank)}° ${bank > 0 ? 'right' : 'left'}`;
  const glide = { transition: 'transform 260ms linear' };

  return (
    <svg
      role="img"
      aria-label={`Heading ${heading}° ${compassPoint(heading)}. ${banking}.`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="block w-full"
    >
      <defs>
        <linearGradient id={`${id}-fade`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.2" stopColor="#fff" />
          <stop offset="0.8" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={WIDTH} height={HEIGHT}>
          <rect width={WIDTH} height={HEIGHT} fill={`url(#${id}-fade)`} />
        </mask>
      </defs>

      <g mask={`url(#${id}-mask)`}>
        <g style={{ transform: `rotate(${-turn}deg)`, transformOrigin: `${CX}px ${CY}px`, ...glide }}>
          <circle cx={CX} cy={CY} r={RADIUS} fill="none" stroke="rgb(var(--line))" strokeOpacity="0.4" />
          {Array.from({ length: 72 }, (_, i) => {
            const major = i % 6 === 0;
            const length = major ? 10 : i % 2 === 0 ? 7 : 4;
            return (
              <line
                key={i}
                x1={CX}
                x2={CX}
                y1={CY - RADIUS}
                y2={CY - RADIUS + length}
                stroke={major ? 'rgb(var(--ink))' : 'rgb(var(--muted))'}
                strokeWidth={major ? 1.6 : 1}
                strokeOpacity={major ? 1 : 0.7}
                transform={`rotate(${i * 5} ${CX} ${CY})`}
              />
            );
          })}
          {POINTS.map((label, i) => (
            <text
              key={label}
              x={CX}
              y={CY - RADIUS + 24}
              textAnchor="middle"
              fontSize={i % 3 === 0 ? 13 : 11}
              fontWeight={i % 3 === 0 ? 700 : 400}
              fill={i % 3 === 0 ? 'rgb(var(--ink))' : 'rgb(var(--muted))'}
              transform={`rotate(${i * 30} ${CX} ${CY})`}
            >
              {label}
            </text>
          ))}
        </g>
      </g>

      <path d={`M${CX - 6} 5h12l-6 10Z`} fill="rgb(var(--accent))" />
      <text x={CX} y="73" textAnchor="middle" fontSize="25" fill="rgb(var(--ink))" className="display figures">
        {heading}°<tspan dx="5" fontSize="13" fill="rgb(var(--muted))">{compassPoint(heading)}</tspan>
      </text>

      {/* The world stays level and the aircraft leans, as it looks from behind. */}
      <g transform={`translate(${CX} 119)`}>
        <path d="M-104 0h32M72 0h32" stroke="rgb(var(--line))" strokeOpacity="0.6" />
        {[-30, -20, -10, 10, 20, 30].map((tick) => (
          <g key={tick}>
            <path d="M-72 0h6" stroke="rgb(var(--muted))" strokeOpacity="0.8" transform={`rotate(${tick})`} />
            <path d="M66 0h6" stroke="rgb(var(--muted))" strokeOpacity="0.8" transform={`rotate(${tick})`} />
          </g>
        ))}
        <g style={{ transform: `rotate(${sample.bankDeg}deg)`, ...glide }}>
          <path d={AIRFRAME} fill={color} className={ALTITUDE_TONE} />
        </g>
      </g>
    </svg>
  );
}

/** One reading; null for one that was not reported. */
function Figure({ label, quantity }: { label: string; quantity: Quantity | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="figures mt-0.5 whitespace-nowrap">
        {quantity ? (
          <>
            <span className="display text-[1.375rem]">{quantity.value}</span>
            <span className="ml-1 text-xs text-muted">{quantity.unit}</span>
          </>
        ) : <span className="leading-[1.375rem] text-muted">Not reported</span>}
      </dd>
    </div>
  );
}

/** Heading, bank, altitude, speed and rate of climb, read from the motion model as the clock runs. */
export function Instruments({ sample }: { sample: FlightSample }) {
  const units = useSettingsStore((state) => state.settings.units);
  const palette = useSettingsStore((state) => state.settings.altitudePalette);
  return (
    <section aria-label="Instruments" className="border-t border-line/15 pb-4 pt-3">
      <Compass sample={sample} color={altitudeCss(metersToFeet(sample.altitudeM), palette)} />
      <dl className="mt-3 flex justify-between gap-3">
        <Figure label="Altitude" quantity={sample.onGround ? { value: 'Ground', unit: '' } : altitudeQuantity(sample.altitudeM, units)} />
        <Figure label="Ground speed" quantity={sample.speedKnown ? speedQuantity(sample.speedMs, units) : null} />
        <Figure label="Vertical speed" quantity={climbQuantity(sample.verticalMs, units)} />
      </dl>
    </section>
  );
}
