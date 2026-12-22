import type { ClockSetting, Units } from '../store/settingsStore';

const FEET_PER_M = 3.28084;
const KNOTS_PER_MS = 1.943844;
const METRES_PER_NMI = 1852;

/** A number and its unit, kept apart so an instrument can set them at different sizes. */
export interface Quantity {
  value: string;
  unit: string;
}

const text = ({ value, unit }: Quantity) => `${value} ${unit}`;
const whole = (value: number) => (Math.round(value) + 0).toLocaleString('en-US');

/** Height in feet or metres, to the nearest 25 ft that transponders report. */
export function altitudeQuantity(metres: number, units: Units = 'aviation'): Quantity {
  if (units === 'metric') return { value: whole(Math.round(metres / 10) * 10), unit: 'm' };
  return { value: whole(Math.round((metres * FEET_PER_M) / 25) * 25), unit: 'ft' };
}

export function speedQuantity(metresPerSecond: number, units: Units = 'aviation'): Quantity {
  return units === 'metric'
    ? { value: whole(metresPerSecond * 3.6), unit: 'km/h' }
    : { value: whole(metresPerSecond * KNOTS_PER_MS), unit: 'kt' };
}

export function distanceQuantity(metres: number, units: Units = 'aviation'): Quantity {
  return units === 'metric'
    ? { value: whole(metres / 1000), unit: 'km' }
    : { value: whole(metres / METRES_PER_NMI), unit: 'nmi' };
}

/** Rate of climb with an explicit sign; level flight reads as a plain 0. */
export function climbQuantity(metresPerSecond: number, units: Units = 'aviation'): Quantity {
  const metric = units === 'metric';
  const rounded = metric
    ? Math.round(metresPerSecond * 10) / 10
    : Math.round((metresPerSecond * FEET_PER_M * 60) / 50) * 50;
  const digits = Math.abs(rounded).toLocaleString('en-US', metric ? { minimumFractionDigits: rounded ? 1 : 0 } : {});
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return { value: `${sign}${digits}`, unit: metric ? 'm/s' : 'ft/min' };
}

export function formatAltitude(metres: number | null | undefined, units: Units = 'aviation'): string {
  if (metres == null) return 'Unknown';
  return metres <= 0 ? 'Ground' : text(altitudeQuantity(metres, units));
}

export function formatSpeed(metresPerSecond: number | null | undefined, units: Units = 'aviation'): string {
  return metresPerSecond == null ? 'Unknown' : text(speedQuantity(metresPerSecond, units));
}

export function formatDistance(metres: number | null | undefined, units: Units = 'aviation'): string {
  return metres == null ? 'Unknown' : text(distanceQuantity(metres, units));
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** The nearest of the eight compass points. */
export function compassPoint(degrees: number): string {
  return COMPASS[((Math.round(degrees / 45) % 8) + 8) % 8];
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Wall-clock time of an instant in Unix milliseconds, 24-hour: "18:58", or "18:58:04" with
 * seconds. The zone is not included; show `clockZone(mode)` next to it.
 */
export function formatClock(ms: number, mode: ClockSetting = 'utc', withSeconds = false): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return '--:--';
  const parts = mode === 'utc'
    ? [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    : [date.getHours(), date.getMinutes(), date.getSeconds()];
  return parts.slice(0, withSeconds ? 3 : 2).map(pad).join(':');
}

/** What to call the clock in use: "UTC", or the visitor's own zone, e.g. "CST" or "GMT+1". */
export function clockZone(mode: ClockSetting = 'utc', ms = Date.now()): string {
  if (mode === 'utc') return 'UTC';
  const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
    .formatToParts(new Date(ms))
    .find((part) => part.type === 'timeZoneName');
  return zone?.value ?? 'local';
}

/** Calendar day of an instant, e.g. "8 Nov 2026", or "8 November 2026" for prose. */
export function formatDay(ms: number, mode: ClockSetting = 'utc', month: 'short' | 'long' = 'short'): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return 'Unknown';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month,
    year: 'numeric',
    timeZone: mode === 'utc' ? 'UTC' : undefined,
  }).format(date);
}

function parse(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatUtcTime(value: string | number | Date | null | undefined): string {
  const date = parse(value);
  return date ? `${formatClock(date.getTime())} UTC` : 'Unknown';
}

/** Wall-clock time in an airport's IANA time zone, e.g. "06:45"; null when either is unknown. */
export function formatZoneTime(value: string | number | Date | null | undefined, tz: string | null | undefined): string | null {
  const date = parse(value);
  if (!date || !tz) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  } catch {
    return null;
  }
}

/** "8 min", "1 h 05 min" or, under a minute, "40 s". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${pad(minutes % 60)} min`;
}

export function formatFlightCount(count: number): string {
  return `${count.toLocaleString('en-US')} aircraft`;
}

/** Country name for an ISO 3166 code as used in the airport reference; other text passes through. */
export function countryName(code: string | null | undefined): string {
  if (!code) return '';
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
