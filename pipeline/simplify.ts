import { KEEP_EVERY_S } from '../shared/gaps';
import { headingDelta, normalizeDegrees } from '../src/sim/geodesy';
import { haversineM, wrapLonDelta } from './geo';
import type { SimplifyOptions, TrackPoint } from './types';

/**
 * Measures horizontal error in meters and vertical error in feet against a..b
 * interpolated at p's time, wrapping longitude across the antimeridian.
 * If b's time is not after a's, a is the reference position.
 * Ground points, ground endpoints, or missing altitudes have zero vertical error.
 */
export function sedError(p: TrackPoint, a: TrackPoint, b: TrackPoint): { horizM: number; vertFt: number } {
  const span = b.t - a.t;
  const f = span > 0 ? (p.t - a.t) / span : 0;
  const lat = a.lat + f * (b.lat - a.lat);
  const lon = a.lon + f * wrapLonDelta(b.lon - a.lon);
  const horizM = haversineM(p.lat, p.lon, lat, lon);
  let vertFt = 0;
  if (!p.ground && !a.ground && !b.ground && p.altFt !== null && a.altFt !== null && b.altFt !== null) {
    vertFt = Math.abs(p.altFt - (a.altFt + f * (b.altFt - a.altFt)));
  }
  return { horizM, vertFt };
}

/** The motion model too takes an aircraft on the ground for parked across a longer gap than this. */
const PARKED_GAP_S = 180;

export function onTheHour(point: TrackPoint): boolean {
  return point.t % 3600 === 0;
}

/**
 * Adds a point at every UTC hour the track passes through without one, interpolated between its
 * neighbours. Between a point on the ground and one in the air, the earlier one says which it is.
 * Between two on the ground that lie far apart the aircraft stood still.
 */
export function markHours(points: TrackPoint[]): TrackPoint[] {
  const out = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    for (let t = (Math.floor(a.t / 3600) + 1) * 3600; t < b.t; t += 3600) {
      const f = (t - a.t) / (b.t - a.t);
      out.push({
        t,
        lat: a.lat + f * (b.lat - a.lat),
        lon: wrapLonDelta(a.lon + f * wrapLonDelta(b.lon - a.lon)),
        altFt: a.altFt !== null && b.altFt !== null ? a.altFt + f * (b.altFt - a.altFt) : a.altFt,
        ground: a.ground,
        gsKt: a.ground && b.ground && b.t - a.t > PARKED_GAP_S ? 0 : a.gsKt + f * (b.gsKt - a.gsKt),
        trk: normalizeDegrees(a.trk + f * headingDelta(a.trk, b.trk)),
        cs: a.cs,
      });
    }
    out.push(b);
  }
  return out;
}

type Anchor = (point: TrackPoint) => boolean;

/**
 * Step 1: keep first/last, points spaced >= minSpacingS, ground-state changes, and anchors. In the air it also keeps a
 * point whose loss would leave more than KEEP_EVERY_S, which includes the last one before a silence.
 */
export function resamplePoints(points: TrackPoint[], opts: SimplifyOptions, anchor?: Anchor): TrackPoint[] {
  if (points.length <= 2) return points.slice();
  const out: TrackPoint[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const last = out[out.length - 1]!;
    if (p.t - last.t >= opts.minSpacingS || p.ground !== last.ground || anchor?.(p)
      || (!p.ground && points[i + 1]!.t - last.t > KEEP_EVERY_S)) out.push(p);
  }
  out.push(points[points.length - 1]!);
  return out;
}

/**
 * Resamples points in time order, then simplifies using horizontal tolerance in meters
 * and vertical tolerance in feet. minSpacingS is the resampling interval in seconds;
 * error tolerances apply to the resampled points. Keeps the endpoints and both sides
 * of each resampled ground-state transition, returning original point objects in a new array.
 * Points that satisfy `anchor` are kept as well, and one at least every KEEP_EVERY_S, so that a longer
 * space between two points shows a silence and not a straight flight.
 */
export function simplifyTrack(points: TrackPoint[], opts: SimplifyOptions, anchor?: Anchor): TrackPoint[] {
  const pts = resamplePoints(points, opts, anchor);
  const n = pts.length;
  if (n <= 2) return pts;

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  for (let i = 1; i < n; i++) {
    if (pts[i]!.ground !== pts[i - 1]!.ground) {
      keep[i - 1] = 1;
      keep[i] = 1;
    }
    if (anchor?.(pts[i]!)) keep[i] = 1;
  }

  keepWithinTolerance(pts, keep, opts);
  let added = false;
  for (let i = 1, last = 0; i < n; i++) {
    // An aircraft on the ground at both ends of a silence was parked, whether it said so or not.
    if (keep[i]) last = i;
    else if (!pts[i]!.ground && pts[i + 1]!.t - pts[last]!.t > KEEP_EVERY_S) {
      keep[last = i] = 1;
      added = true;
    }
  }
  // A point added inside a segment moves the line that the others there were measured from.
  if (added) keepWithinTolerance(pts, keep, opts);
  return pts.filter((_, i) => keep[i]);
}

/** Iterative RDP between every pair of consecutive kept points: marks more of them until the rest are within tolerance. */
function keepWithinTolerance(pts: TrackPoint[], keep: Uint8Array, opts: SimplifyOptions): void {
  const stack: Array<[number, number]> = [];
  let prev = 0;
  for (let i = 1; i < pts.length; i++) {
    if (!keep[i]) continue;
    if (i - prev > 1) stack.push([prev, i]);
    prev = i;
  }
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = 1;
    let worstIdx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const e = sedError(pts[i]!, pts[lo]!, pts[hi]!);
      const ratio = Math.max(e.horizM / opts.horizM, e.vertFt / opts.vertFt);
      if (ratio > worst) {
        worst = ratio;
        worstIdx = i;
      }
    }
    if (worstIdx < 0) continue;
    keep[worstIdx] = 1;
    if (worstIdx - lo > 1) stack.push([lo, worstIdx]);
    if (hi - worstIdx > 1) stack.push([worstIdx, hi]);
  }
}
