import type { Fleet } from './fleet';

/** How far a projection may run past the recording, in seconds. */
export const PROJECTION_HORIZON_S = 3600;

/** Playable range, in Unix milliseconds. `recordedEnd` is where observation stops. */
export interface TimeWindow {
  start: number;
  recordedEnd: number;
  end: number;
}

/**
 * The range the clock may cover: the recording, plus one hour of projection when that is on and
 * some aircraft were still airborne at the end. When recorded data continues in the next hour, the
 * recording is all there is to play here.
 */
export function timeWindow(fleet: Fleet | null, project: boolean, moreRecorded = false): TimeWindow | null {
  if (!fleet?.bounds) return null;
  const [start, recordedEnd] = fleet.bounds.map((seconds) => seconds * 1000);
  const end = project && !moreRecorded && fleet.canProject ? recordedEnd + PROJECTION_HORIZON_S * 1000 : recordedEnd;
  return end > start ? { start, recordedEnd, end } : null;
}
