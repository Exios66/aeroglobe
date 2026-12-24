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
  /** The recording goes on in the next hour's file, so a report at `recordedEnd` belongs to that one. */
  endsAtHour?: true;
}

/**
 * The range the clock may cover: the recording, plus one hour of projection when that is on and
 * some aircraft were still airborne at the end, or 90 seconds when all of those were landing. There is no projection when the data continues in
 * the next hour's file, which `nextHour` gives as an hour of the day in UTC. In a day of several
 * files, `hourEnd` is where this file's hour ends, and the recording is that hour alone:
 * observations of a few aircraft may reach far past either end of it, but the other files have them all.
 */
export function timeWindow(
  fleet: Fleet | null, project: boolean, nextHour: number | null = null, hourEnd: number | null = nextHour,
): TimeWindow | null {
  if (!fleet?.bounds) return null;
  let [start, recordedEnd] = fleet.bounds.map((seconds) => seconds * 1000);
  let endsAtHour: true | undefined;
  if (hourEnd !== null) {
    const sinceBoundary = (((start - hourEnd * HOUR_MS) % DAY_MS) + DAY_MS) % DAY_MS;
    const boundary = start - sinceBoundary + DAY_MS;
    start = Math.max(start, boundary - HOUR_MS);
    recordedEnd = Math.min(recordedEnd, boundary);
    if (recordedEnd === boundary) endsAtHour = true;
  }
  const projectedS = project && nextHour === null ? Math.min(PROJECTION_HORIZON_S, fleet.projectableS) : 0;
  const end = recordedEnd + projectedS * 1000;
  if (end <= start) return null;
  return { start, recordedEnd, end, ...(endsAtHour && { endsAtHour }) };
}
