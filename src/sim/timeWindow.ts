import type { Fleet } from './fleet';

/** How far a projection may run past the recording, in seconds. */
export const PROJECTION_HORIZON_S = 3600;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Playable range, in Unix milliseconds. `recordedEnd` is where observation stops. */
export interface TimeWindow {
  start: number;
  recordedEnd: number;
  end: number;
}

/**
 * The range the clock may cover: the recording, plus one hour of projection when that is on and
 * some aircraft were still airborne at the end. When the data continues in the next hour's file,
 * which `nextHour` gives as an hour of the day in UTC, the range is this hour alone: observations
 * of a few aircraft may reach past either end of it, but the neighbouring files have them all.
 */
export function timeWindow(fleet: Fleet | null, project: boolean, nextHour: number | null = null): TimeWindow | null {
  if (!fleet?.bounds) return null;
  let [start, recordedEnd] = fleet.bounds.map((seconds) => seconds * 1000);
  if (nextHour !== null) {
    const sinceBoundary = (((start - nextHour * HOUR_MS) % DAY_MS) + DAY_MS) % DAY_MS;
    const boundary = start - sinceBoundary + DAY_MS;
    start = Math.max(start, boundary - HOUR_MS);
    recordedEnd = Math.min(recordedEnd, boundary);
  }
  const projects = project && nextHour === null && fleet.canProject;
  const end = projects ? recordedEnd + PROJECTION_HORIZON_S * 1000 : recordedEnd;
  return end > start ? { start, recordedEnd, end } : null;
}
