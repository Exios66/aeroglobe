import { useId, useMemo } from 'react';
import { PROJECTED, type Fleet } from '../../sim/fleet';
import { stretchesOf } from '../../sim/silence';
import { PROJECTION_HORIZON_S } from '../../sim/timeWindow';
import { useFlightStore, useSettingsStore, useUiStore, type Units } from '../../store';
import { ALTITUDE_MAX_FT, ALTITUDE_STOPS } from '../../theme/altitude';
import type { Flight } from '../../types/flight';
import { ALTITUDE_TONE } from '../ui/altitudeTone';
import { altitudeQuantity, clockZone, formatAltitude, formatClock } from '../../utils/format';
import { useSimulated } from './useSimulated';

const WIDTH = 312;
const HEIGHT = 124;
const LEFT = 42;
const RIGHT = WIDTH - 6;
const TOP = 8;
const BOTTOM = 98;
const MAX_M = ALTITUDE_MAX_FT * 0.3048;
const PROJECTION_STEPS = 60;
/** Less than this is a point, not a profile. */
const MIN_SPAN_S = 120;

const GRID: Record<Units, number[]> = {
  aviation: [0, 15_000, 30_000, 45_000].map((feet) => feet * 0.3048),
  metric: [0, 4000, 8000, 12_000],
};

type Point = [seconds: number, metres: number];

interface Profile {
  recorded: Point[];
  projected: Point[];
}

/** Altitude over the recorded track, then over the aircraft's projection up to `until`, in Unix seconds; null for none. */
export function altitudeProfile(flight: Flight, fleet: Fleet | null, until: number | null): Profile {
  const recorded = (flight.track ?? []).map(({ timestamp, altitude }): Point => [timestamp, altitude]);
  const projected: Point[] = [];
  const last = recorded.at(-1);
  if (fleet && until !== null && last && until > last[0] && !flight.onGround) {
    for (let i = 1; i <= PROJECTION_STEPS; i++) {
      const time = last[0] + ((until - last[0]) * i) / PROJECTION_STEPS;
      const sample = fleet.sample(flight.icao24, time, { project: true, horizonS: PROJECTION_HORIZON_S });
      if (sample?.source !== PROJECTED) break;
      projected.push([time, sample.altitudeM]);
    }
    if (projected.length) projected.unshift(last);
  }
  return { recorded, projected };
}

/** The flight's altitude over time in the colours of the altitude scale, with the clock marked. */
export function AltitudeProfile({ flight, time, altitudeM }: { flight: Flight; time: number; altitudeM: number | null }) {
  const id = useId().replace(/:/g, '');
  const fleet = useFlightStore((state) => state.fleet);
  const simulated = useSimulated();
  const { units, altitudePalette, clock } = useSettingsStore((state) => state.settings);
  // The playable range has no projection when that is off, or when the next hour's file takes over.
  const until = useUiStore(({ timeWindow }) => (timeWindow && timeWindow.end > timeWindow.recordedEnd ? timeWindow.end / 1000 : null));
  const { recorded, projected } = useMemo(() => altitudeProfile(flight, fleet, until), [flight, fleet, until]);

  const stretches = useMemo(
    () => stretchesOf(flight.track ?? []).map(({ points, crossing }) => ({
      crossing, points: points.map(({ timestamp, altitude }): Point => [timestamp, altitude]),
    })),
    [flight],
  );

  const [solid, crossings] = [stretches.filter(({ crossing }) => !crossing), stretches.filter(({ crossing }) => crossing)];

  const first = recorded[0];
  const last = projected.at(-1) ?? recorded.at(-1);
  if (!first || !last || last[0] - first[0] < MIN_SPAN_S) return null;

  const highest = Math.max(...recorded.map(([, metres]) => metres), ...projected.map(([, metres]) => metres));
  // Business jets cruise above the top of the colour scale, so the axis grows to hold them.
  const top = Math.max(MAX_M, highest + 300);
  const x = (seconds: number) => LEFT + ((seconds - first[0]) / (last[0] - first[0])) * (RIGHT - LEFT);
  const y = (metres: number) => BOTTOM - (Math.max(0, metres) / top) * (BOTTOM - TOP);
  const line = (points: Point[]) => points.map(([s, m], i) => `${i ? 'L' : 'M'}${x(s).toFixed(1)} ${y(m).toFixed(1)}`).join('');
  const area = (points: Point[]) => `${line(points)}L${x(points[points.length - 1][0]).toFixed(1)} ${BOTTOM}L${x(points[0][0]).toFixed(1)} ${BOTTOM}Z`;

  const boundary = recorded.at(-1) as Point;
  const seconds = Math.min(last[0], Math.max(first[0], time / 1000));
  const inRange = time / 1000 >= first[0] && time / 1000 <= last[0];
  const label = (s: number) => formatClock(s * 1000, clock);
  const summary = `Altitude from ${label(first[0])} to ${label(last[0])} ${clockZone(clock, time)}: `
    + `starts at ${formatAltitude(first[1], units)}, highest ${formatAltitude(highest, units)}, ends at ${formatAltitude(last[1], units)}.`
    + (projected.length ? ` Projected after ${label(boundary[0])}.` : '');
  // The time where recording stops gets its own label only when there is room for it.
  const showBoundary = projected.length > 0 && x(boundary[0]) > LEFT + 48 && x(boundary[0]) < RIGHT - 48;

  return (
    <section aria-labelledby={`${id}-title`} className="border-t border-line/15 py-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 id={`${id}-title`} className="font-bold">Altitude over time</h3>
        <span className="flex gap-3 text-xs text-muted">
          {recorded.length > 1 && x(boundary[0]) - LEFT > 3 && <Key label={simulated ? 'Simulated' : 'Recorded'} />}
          {crossings.length > 0 && <Key label="Out of range" dashed />}
          {projected.length > 0 && <Key label="Projected" dashed />}
        </span>
      </div>
      <svg role="img" aria-label={summary} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block w-full overflow-visible">
        <defs>
          {/* In user space, because a level path has no height for a bounding-box gradient to span. */}
          <linearGradient id={`${id}-scale`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={BOTTOM} y2={y(MAX_M)}>
            {ALTITUDE_STOPS[altitudePalette].map(([feet, color]) => (
              <stop key={feet} offset={feet / ALTITUDE_MAX_FT} stopColor={color} />
            ))}
          </linearGradient>
        </defs>
        {GRID[units].map((metres) => (
          <g key={metres}>
            <line x1={LEFT} x2={RIGHT} y1={y(metres)} y2={y(metres)} stroke="rgb(var(--line))" strokeOpacity={metres ? 0.16 : 0.45} />
            <text x={LEFT - 6} y={y(metres) + 3.5} textAnchor="end" fontSize="10" fill="rgb(var(--muted))" className="figures">
              {metres ? altitudeQuantity(metres, units).value : altitudeQuantity(0, units).unit}
            </text>
          </g>
        ))}
        {recorded.length > 1 && (
          <g className={ALTITUDE_TONE}>
            <path d={solid.map(({ points }) => area(points)).join('')} fill={`url(#${id}-scale)`} fillOpacity="0.22" />
            <path d={solid.map(({ points }) => line(points)).join('')} fill="none" stroke={`url(#${id}-scale)`} strokeWidth="2.25" strokeLinejoin="round" />
            {crossings.length > 0 && (
              <>
                <path d={crossings.map(({ points }) => area(points)).join('')} fill={`url(#${id}-scale)`} fillOpacity="0.07" />
                <path d={crossings.map(({ points }) => line(points)).join('')} fill="none" stroke={`url(#${id}-scale)`} strokeWidth="2" strokeDasharray="5 4" />
              </>
            )}
          </g>
        )}
        {projected.length > 0 && (
          <>
            <g className={ALTITUDE_TONE}>
              <path d={area(projected)} fill={`url(#${id}-scale)`} fillOpacity="0.07" />
              <path d={line(projected)} fill="none" stroke={`url(#${id}-scale)`} strokeWidth="2" strokeDasharray="5 4" />
            </g>
            <line x1={x(boundary[0])} x2={x(boundary[0])} y1={TOP} y2={BOTTOM} stroke="rgb(var(--line))" strokeOpacity="0.5" />
          </>
        )}
        {inRange && altitudeM !== null && (
          <g>
            <line x1={x(seconds)} x2={x(seconds)} y1={TOP - 4} y2={BOTTOM} stroke="rgb(var(--ink))" strokeWidth="1.25" />
            <circle cx={x(seconds)} cy={y(altitudeM)} r="4.5" fill="rgb(var(--ink))" stroke="rgb(var(--panel))" strokeWidth="2" />
          </g>
        )}
        <g fontSize="10" fill="rgb(var(--muted))" className="figures">
          <text x={LEFT} y={HEIGHT - 11}>{label(first[0])}</text>
          {showBoundary && <text x={x(boundary[0])} y={HEIGHT - 11} textAnchor="middle">{label(boundary[0])}</text>}
          <text x={RIGHT} y={HEIGHT - 11} textAnchor="end">{label(last[0])} {clockZone(clock, time)}</text>
        </g>
      </svg>
    </section>
  );
}

function Key({ label, dashed }: { label: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg aria-hidden="true" width="16" height="2" className="overflow-visible">
        <line x2="16" y1="1" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray={dashed ? '4 2.5' : undefined} />
      </svg>
      {label}
    </span>
  );
}
