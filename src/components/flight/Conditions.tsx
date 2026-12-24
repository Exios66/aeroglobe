import type { ReactNode } from 'react';
import { groundMach, horizonDistanceM, standardAtmosphere } from '../../sim/atmosphere';
import type { FlightSample } from '../../sim/fleet';
import { DEG } from '../../sim/geodesy';
import { daylightAt, sunElevation, type Daylight } from '../../sim/solar';
import { useSettingsStore } from '../../store';
import { formatDistance } from '../../utils/format';

/** Below this, a Mach number says nothing. */
const MACH_FROM_MS = 60;
/** Ground speed this close to sound comes from a tailwind, so still air says nothing about the aircraft. */
const MACH_BELOW = 0.95;

/** Where the Sun is and what that means from the aircraft, in words. */
export function describeSun(elevation: number, light: Daylight): string {
  const degrees = Math.round(Math.abs(elevation));
  const place = degrees === 0 ? 'Sun on the horizon' : `Sun ${degrees}° ${elevation > 0 ? 'above' : 'below'} the horizon`;
  if (light === 'day') return elevation < -0.5 ? `${place}, still in view from this height` : `${place}, daylight`;
  return `${place}, ${light}`;
}

/** The Sun against a level horizon, at its real angle. */
function SunDial({ elevation }: { elevation: number }) {
  const y = 20 - Math.sin(elevation * DEG) * 15;
  const up = elevation > -0.833;
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" width="40" height="40" className="shrink-0">
      <circle cx="20" cy="20" r="19" fill="rgb(var(--raised))" fillOpacity="0.6" />
      <path d="M1 20a19 19 0 0 0 38 0Z" fill="rgb(var(--space))" fillOpacity="0.75" />
      <circle cx="20" cy={y} r="4.5" fill={up ? 'rgb(var(--accent))' : 'none'} stroke="rgb(var(--accent))" strokeWidth="1.4" />
      <path d="M1 20h38" stroke="rgb(var(--ink))" strokeOpacity="0.7" />
    </svg>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <dt className="text-muted">{label}</dt>
      <dd className="figures text-right">{children}</dd>
    </div>
  );
}

/** What it is like up there, from the standard atmosphere and the Sun's position. */
export function Conditions({ sample, time, airborne }: { sample: FlightSample; time: number; airborne: boolean }) {
  const units = useSettingsStore((state) => state.settings.units);
  const { longitude, latitude, altitudeM, speedMs } = sample;
  const elevation = sunElevation(longitude, latitude, time);
  const mach = groundMach(speedMs, altitudeM);
  const celsius = Math.round(standardAtmosphere(altitudeM).temperatureK - 273.15);
  return (
    <section aria-label="Conditions" className="border-t border-line/15 py-4">
      <div className="flex items-center gap-3">
        <SunDial elevation={elevation} />
        <p>{describeSun(elevation, daylightAt(longitude, latitude, altitudeM, time))}</p>
      </div>
      {airborne && (
        <dl className="mt-2.5">
          {speedMs > MACH_FROM_MS && mach < MACH_BELOW && <Row label="Mach, still air">{mach.toFixed(2)}</Row>}
          <Row label="Outside air, standard day">{`${celsius < 0 ? '−' : ''}${Math.abs(celsius)} °C`}</Row>
          <Row label="Distance to the horizon">{formatDistance(horizonDistanceM(altitudeM), units)}</Row>
        </dl>
      )}
    </section>
  );
}
