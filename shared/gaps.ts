/**
 * What a long silence between two reports of an aircraft means. The pipeline and the motion model must agree on it, so
 * the rule is here.
 */

/** The pipeline keeps a report at least this often, in seconds, wherever there were any. */
export const KEEP_EVERY_S = 480;

/** Kept reports further apart than this had none between them: the aircraft was out of range. */
export const SILENT_S = 600;

/** Two reports from the ground closer together than this are from one airport: the aircraft was parked in between. */
export const ONE_AIRPORT_M = 10_000;

/** The slowest average, as a share of the speeds reported at either end, at which it flew on through the silence. */
const FLOWN_SHARE = 0.6;
const MIN_FLYING_MS = 30;

/**
 * Whether an aircraft in the air at both ends of a silence flew from one to the other, as over an ocean. If its average
 * is far below its own speed it landed out of range and took off again, and nothing is known of it in between.
 * Speeds are in metres per second.
 */
export function flewAcross(distanceM: number, seconds: number, speedBefore: number, speedAfter: number): boolean {
  const reported = (speedBefore + speedAfter) / 2;
  return reported >= MIN_FLYING_MS && distanceM / seconds >= reported * FLOWN_SHARE;
}
