import { gzipSync } from 'node:zlib';
import { encodeHour, type SamplePoint } from '../shared/trackCodec';
import { SILENT_S } from '../shared/gaps';
import type { SegmentedTrack } from './segment';
import { simplifyTrack } from './simplify';
import type { SimplifyOptions, TrackPoint } from './types';

export interface BuiltHour {
  h: number;
  json: string;
  bytesGz: number;
  aircraft: number;
}

export class BudgetError extends Error {
  /** Records the requested hour index and the final gzip size in bytes that exceeded its budget. */
  constructor(
    public hour: number,
    public bytesGz: number,
  ) {
    super(`hour ${hour} is ${bytesGz} bytes gzipped, over budget`);
    this.name = 'BudgetError';
  }
}

const MULTIPLIERS = [1, 2, 4, 8, 16];

interface RawEntry {
  id: string;
  cs: string | null;
  f: string | null;
  points: TrackPoint[];
}

const toSample = (p: TrackPoint): SamplePoint => ({
  t: p.t,
  lat: p.lat,
  lon: p.lon,
  altFt: p.ground ? null : p.altFt,
  gsKt: p.gsKt,
  trk: p.trk,
});

/**
 * One entry per run of equal flightOf that has points in [t0, t0+3600), where t0 is Unix
 * seconds, plus one overlap sample per side when available within that run. A flight that was out of range
 * for the whole hour, as over an ocean, has only those two. A selfContained hour
 * has no overlap, but includes the instant it ends.
 */
function sliceEntries(tracks: SegmentedTrack[], t0: number, selfContained: boolean): RawEntry[] {
  const t1 = t0 + 3600;
  const out: RawEntry[] = [];
  for (const { track, flightOf, flights } of tracks) {
    const pts = track.points;
    let a = 0;
    while (a < pts.length) {
      let b = a + 1;
      while (b < pts.length && flightOf[b] === flightOf[a]) b++;
      let first = -1;
      let last = -1;
      for (let i = a; i < b; i++) {
        if (pts[i].t > t1 || (pts[i].t === t1 && !selfContained)) {
          const passing = !selfContained && first < 0 && i > a && flightOf[a] >= 0 && pts[i].t - pts[i - 1].t > SILENT_S;
          if (passing) [first, last] = [i, i - 1];
          break;
        }
        if (pts[i].t < t0) continue;
        if (first < 0) first = i;
        last = i;
      }
      if (first >= 0) {
        const lo = first > a && !selfContained ? first - 1 : first;
        const hi = last + 1 < b && !selfContained ? last + 1 : last;
        let cs: string | null = null;
        for (let i = last; i >= a; i--) {
          if (pts[i].cs !== null) {
            cs = pts[i].cs;
            break;
          }
        }
        out.push({
          id: track.id,
          cs,
          f: flightOf[a] < 0 ? null : flights[flightOf[a]].id,
          points: pts.slice(lo, hi + 1),
        });
      }
      a = b;
    }
  }
  const key = (f: string | null) => f ?? '';
  out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : key(x.f) < key(y.f) ? -1 : key(x.f) > key(y.f) ? 1 : 0));
  return out;
}

/** Serializes an uncompressed hour chunk with simplified samples encoded relative to t0 in Unix seconds. */
function serialise(entries: RawEntry[], t0: number, opts: SimplifyOptions): string {
  return JSON.stringify(encodeHour(t0, entries.map(({ id, cs, f, points }) => ({
    id, cs, f, points: simplifyTrack(points, opts).map(toSample),
  }))));
}

/**
 * Builds the hour at dayStart + h * 3600, with dayStart in Unix seconds and h a zero-based
 * hour index. Includes runs with samples in that hour and available overlap points.
 * Tries simplification spacing/tolerances at 1, 2, 4, 8, and 16 times the supplied values,
 * then drops entries without a flight ID if needed to meet maxBytesGz (inclusive).
 * Returns uncompressed JSON, its level-9 gzip size in bytes, and the number of distinct
 * aircraft retained. An hour with no samples still produces a chunk.
 * selfContained leaves out points outside the hour; tracks must then have a sample at each hour
 * boundary (see markHours), or aircraft vanish between hours. Such an hour also holds every aircraft
 * that stays parked throughout, so only those that fly in it are counted.
 * @throws {BudgetError} If the final chunk still exceeds maxBytesGz.
 */
export function buildHour(
  tracks: SegmentedTrack[],
  dayStart: number,
  h: number,
  opts: { simplify: SimplifyOptions; maxBytesGz: number; selfContained?: boolean },
): BuiltHour {
  const t0 = dayStart + h * 3600;
  const all = sliceEntries(tracks, t0, opts.selfContained ?? false);
  const gz = (json: string) => gzipSync(json, { level: 9 }).length;
  const done = (entries: RawEntry[], json: string, bytesGz: number): BuiltHour => ({
    h,
    json,
    bytesGz,
    aircraft: new Set(entries.filter((e) => !opts.selfContained || e.f !== null).map((e) => e.id)).size,
  });

  let json = '';
  let bytes = 0;
  for (const k of MULTIPLIERS) {
    json = serialise(all, t0, {
      minSpacingS: opts.simplify.minSpacingS * k,
      horizM: opts.simplify.horizM * k,
      vertFt: opts.simplify.vertFt * k,
    });
    bytes = gz(json);
    if (bytes <= opts.maxBytesGz) return done(all, json, bytes);
  }

  const airborne = all.filter((e) => e.f !== null);
  const k = MULTIPLIERS[MULTIPLIERS.length - 1];
  json = serialise(airborne, t0, {
    minSpacingS: opts.simplify.minSpacingS * k,
    horizM: opts.simplify.horizM * k,
    vertFt: opts.simplify.vertFt * k,
  });
  bytes = gz(json);
  if (bytes <= opts.maxBytesGz) return done(airborne, json, bytes);
  throw new BudgetError(h, bytes);
}
