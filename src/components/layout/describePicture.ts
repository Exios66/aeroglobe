import type { TimeWindow } from '../../sim/timeWindow';
import type { ClockSetting } from '../../store/settingsStore';
import { formatDay } from '../../utils/format';
import { formatClockWithZone, formatSpan } from '../timeline/clock';

/** A picture older than this is a recording, whatever its source is called. */
const LIVE_WITHIN_MS = 2 * 60_000;
const HALF_HOUR_MS = 30 * 60_000;

export type SourceKind = 'live' | 'recording' | 'simulated' | 'unknown';

/** `useFlightData` appends notes after a semicolon: "snapshot; hour 3, 4 unavailable". */
function splitSource(source: string | null): { name: string; missingHours: string | null } {
  const [name = '', note = ''] = (source ?? '').split(';').map((part) => part.trim());
  return { name, missingHours: note.match(/hour ([\d, ]+) unavailable/)?.[1] ?? null };
}

/** Only fresh data from the live API counts as live. */
export function sourceKind(source: string | null, stale: boolean, recordedEnd: number | null, now = Date.now()): SourceKind {
  const { name } = splitSource(source);
  if (name === 'opensky') {
    return !stale && recordedEnd !== null && now - recordedEnd < LIVE_WITHIN_MS ? 'live' : 'recording';
  }
  if (name === 'snapshot' || name === 'adsblol') return 'recording';
  if (name === 'fixtures' || name === 'simulated' || name === 'mock') return 'simulated';
  return 'unknown';
}

/** Who made the observations, or null when they are simulated or unattributed. */
export function sourceName(source: string | null): string | null {
  const { name } = splitSource(source);
  if (name === 'opensky' || name === 'snapshot') return 'OpenSky';
  return name === 'adsblol' ? 'adsb.lol' : null;
}

interface Picture {
  source: string | null;
  stale: boolean;
  /** Aircraft that pass the filters. */
  shown: number;
  /** Aircraft on the globe at `time`. */
  total: number;
  /** Aircraft in the data. Some are not on the globe: not heard from yet, or no longer. */
  loaded: number;
  /** How many of those have a report of their own within `range`. In a full day others only cross it, out of range. */
  heard: number;
  /** Unix milliseconds on the clock; null before the first tick. */
  time: number | null;
  range: TimeWindow | null;
  clock: ClockSetting;
  now?: number;
}

/** What the globe is showing, in words; `projected` is set once the clock passes the recording. */
export function describePicture({ source, stale, shown, total, loaded, heard, time, range, clock, now }: Picture): {
  text: string;
  projected: string | null;
  note: string | null;
} {
  const number = (value: number) => value.toLocaleString('en-GB');
  const count = shown === total ? `${number(total)} aircraft` : `${number(shown)} of ${number(total)} aircraft`;
  const observed = range ? Math.min(range.recordedEnd, time ?? range.recordedEnd) : time;
  const when = observed === null ? '' : ` on ${formatDay(observed, clock)} at ${formatClockWithZone(observed, clock)}`;
  const partial = shown === total && total < loaded;
  const hourly = partial && range !== null && range.recordedEnd - range.start > HALF_HOUR_MS;
  const recorded = hourly
    ? `${count} on the globe. ${sourceName(source)} recorded ${number(heard)} in the hour from ${formatClockWithZone(range.start, clock)} on ${formatDay(range.start, clock)}`
    : `${partial ? `${count} on the globe, of ${number(loaded)}` : `${count},`} recorded by ${sourceName(source)}${when}`;
  const kind = sourceKind(source, stale, range?.recordedEnd ?? time, now);
  const { missingHours } = splitSource(source);

  const text = {
    live: `${count}, live from OpenSky`,
    recording: recorded,
    simulated: `${count} in a simulated sample day${when && `, ${when.slice(4)}`}`,
    unknown: `${count}, source not stated${when && `, ${when.slice(4)}`}`,
  }[kind];

  const past = range && time !== null ? time - range.recordedEnd : 0;
  return {
    text,
    projected: past > 0 ? `Projected ${formatSpan(past)} past the ${{ live: 'last report', recording: 'recording', simulated: 'simulated day', unknown: 'recording' }[kind]}` : null,
    note: missingHours && `Not available: ${missingHours.split(',').map((hour) => `${hour.trim().padStart(2, '0')}:00`).join(', ')} UTC`,
  };
}
