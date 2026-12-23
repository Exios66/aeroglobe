import type { TimeWindow } from '../../sim/timeWindow';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const HOUR_MS = 60 * MINUTE;

/** What the scrub track covers: one loaded recording, or a whole day when several hours have data. */
export interface TrackScale {
  start: number;
  end: number;
  /** Midnight UTC of the day shown, when the track covers a day. */
  day: number | null;
}

const TICK_STEPS = [
  5 * SECOND, 10 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR_MS, 2 * HOUR_MS, 3 * HOUR_MS, 6 * HOUR_MS, 12 * HOUR_MS,
];

export function populatedHours(counts: number[]): number[] {
  return counts.flatMap((aircraft, hour) => (aircraft > 0 ? [hour] : []));
}

export function trackScale(range: TimeWindow | null, counts: number[], date: string | null): TrackScale | null {
  const day = date ? Date.parse(`${date}T00:00:00.000Z`) : NaN;
  if (populatedHours(counts).length > 1 && Number.isFinite(day)) {
    return { start: day, end: Math.max(day + 24 * HOUR_MS, range?.end ?? 0), day };
  }
  return range ? { start: range.start, end: range.end, day: null } : null;
}

/** Round times inside the scale, no closer together than `minGapPx`. */
export function ticks(scale: TrackScale, widthPx: number, minGapPx = 68): number[] {
  const perPx = (scale.end - scale.start) / Math.max(1, widthPx);
  const step = TICK_STEPS.find((candidate) => candidate / perPx >= minGapPx) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const times: number[] = [];
  for (let time = Math.ceil(scale.start / step) * step; time <= scale.end; time += step) times.push(time);
  return times;
}

/**
 * Where a requested time can actually be shown. Inside the loaded recording it is a plain seek;
 * elsewhere in the day it needs another hour's file, and hours without data give way to the
 * nearest hour that has some.
 */
export function resolveSeek(
  time: number,
  scale: TrackScale,
  range: TimeWindow | null,
  counts: number[],
  loadedHour: number | null,
): { time: number; hour: number | null } {
  const inRange = (value: number) => (range ? Math.min(range.end, Math.max(range.start, value)) : value);
  if (scale.day === null || (range && time >= range.start && time <= range.end)) return { time: inRange(time), hour: null };
  const wanted = Math.min(23, Math.max(0, Math.floor((time - scale.day) / HOUR_MS)));
  const hour = populatedHours(counts).reduce((nearest, candidate) => (
    Math.abs(candidate - wanted) < Math.abs(nearest - wanted) ? candidate : nearest
  ));
  if (hour === loadedHour) return { time: inRange(time), hour: null };
  const start = scale.day + hour * HOUR_MS;
  return { time: Math.min(start + HOUR_MS - SECOND, Math.max(start, time)), hour };
}
