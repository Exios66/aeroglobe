import type { CameraView } from '../globe/globeApi';

/** A moment and a view, as carried in the address after the "#". Every part is optional. */
export interface SharedView {
  /** Dataset day, "2026-11-08". */
  day?: string;
  /** Hour of that day, UTC. */
  hour?: number;
  /** Clock time in Unix milliseconds. */
  time?: number;
  /** ICAO 24-bit address of the selected aircraft. */
  flight?: string;
  view?: CameraView;
}

const YEAR_2000 = Date.UTC(2000, 0, 1);
const YEAR_2100 = Date.UTC(2100, 0, 1);
const MIN_HEIGHT_M = 50;
const MAX_HEIGHT_M = 100_000_000;

const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));

/** "#day=2026-11-08&hour=18&t=1794164313&flight=a97c49&view=133.659,36.293,1200000,0,-90". */
export function encodeSharedView({ day, hour, time, flight, view }: SharedView): string {
  const parts: string[] = [];
  if (day) parts.push(`day=${day}`);
  if (hour !== undefined) parts.push(`hour=${hour}`);
  if (time !== undefined) parts.push(`t=${Math.round(time / 1000)}`);
  if (flight) parts.push(`flight=${flight}`);
  if (view) {
    parts.push(`view=${[
      trim(view.longitude, 3), trim(view.latitude, 3), trim(view.height, 0), trim(view.heading ?? 0, 0), trim(view.pitch ?? -90, 0),
    ].join(',')}`);
  }
  return parts.length ? `#${parts.join('&')}` : '';
}

function decodeDay(raw: string | null): string | undefined {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const parsed = new Date(`${raw}T00:00:00Z`);
  // Rejects dates such as 2026-02-31, which would roll over.
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(raw) ? raw : undefined;
}

function decodeView(raw: string | null): CameraView | undefined {
  const fields = raw?.split(',') ?? [];
  if (fields.length !== 5 || fields.some((field) => !/^-?\d{1,9}(\.\d{1,6})?$/.test(field))) return undefined;
  const [longitude, latitude, height, heading, pitch] = fields.map(Number);
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return undefined;
  if (height < MIN_HEIGHT_M || height > MAX_HEIGHT_M || heading < 0 || heading > 360 || Math.abs(pitch) > 90) return undefined;
  return { longitude, latitude, height, heading, pitch };
}

/** Reads a shared address. Anything malformed or out of range is dropped; null when nothing is left. */
export function decodeSharedView(hash: string): SharedView | null {
  const fields = new URLSearchParams(hash.replace(/^#/, ''));
  const shared: SharedView = {};

  const day = decodeDay(fields.get('day'));
  if (day) shared.day = day;
  const hour = fields.get('hour');
  if (hour && /^\d{1,2}$/.test(hour) && Number(hour) < 24) shared.hour = Number(hour);
  const seconds = fields.get('t');
  if (seconds && /^\d{9,11}$/.test(seconds)) {
    const time = Number(seconds) * 1000;
    if (time >= YEAR_2000 && time < YEAR_2100) shared.time = time;
  }
  const flight = fields.get('flight')?.toLowerCase();
  if (flight && /^[0-9a-f]{6}$/.test(flight)) shared.flight = flight;
  const view = decodeView(fields.get('view'));
  if (view) shared.view = view;
  return Object.keys(shared).length ? shared : null;
}
