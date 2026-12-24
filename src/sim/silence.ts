import { flewAcross, SILENT_S } from '../../shared/gaps';
import type { FlightTrackPoint } from '../types/flight';
import { distanceM } from './geodesy';

/**
 * An aircraft silent for longer than this, in seconds, is no longer known to be there. It is held at its last
 * observation until then, and is projected onward only if the recording stopped before that.
 */
export const SILENCE_LIMIT_S = 90;

/** Two reports from the ground closer together than this are from one airport. */
const ONE_AIRPORT_M = 10_000;

/** How the time between two reports in a row is known. */
export type Between =
  /** Close enough in time to join. */
  | 'followed'
  /** Silent on the ground: it stood there. */
  | 'parked'
  /** Out of range, but it came out where its own speed would have taken it. */
  | 'crossing'
  /** Anything may have happened, most often a landing and another takeoff out of range. */
  | 'unknown';

type Report = Pick<FlightTrackPoint, 'longitude' | 'latitude' | 'altitude' | 'timestamp' | 'speed'>;

export function between(a: Report, b: Report): Between {
  const seconds = b.timestamp - a.timestamp;
  if (seconds <= SILENT_S) return 'followed';
  const grounded = Number(a.altitude <= 0) + Number(b.altitude <= 0);
  if (grounded === 1) return 'unknown';
  const metres = distanceM([a.longitude, a.latitude], [b.longitude, b.latitude]);
  if (grounded) return metres < ONE_AIRPORT_M ? 'parked' : 'unknown';
  return flewAcross(metres, seconds, a.speed ?? 0, b.speed ?? 0) ? 'crossing' : 'unknown';
}

export interface Stretch<T> {
  points: T[];
  /** True for the two reports on either side of a crossing. What lies between them is worked out, not recorded. */
  crossing: boolean;
}

/** The track in pieces: recorded ones, the crossings that join them, and nothing where it is unknown what happened. */
export function stretchesOf<T extends Report>(track: T[]): Stretch<T>[] {
  const stretches: Stretch<T>[] = [];
  let points: T[] = [];
  track.forEach((point, i) => {
    const gap = i > 0 ? between(track[i - 1], point) : 'followed';
    if (gap === 'crossing' || gap === 'unknown') {
      stretches.push({ points, crossing: false });
      if (gap === 'crossing') stretches.push({ points: [track[i - 1], point], crossing: true });
      points = [];
    }
    points.push(point);
  });
  if (points.length) stretches.push({ points, crossing: false });
  return stretches;
}
