import { flewAcross } from '../shared/gaps';
import { quantise } from '../shared/trackCodec';
import type { AirportIndex } from './airportIndex';
import { haversineKm } from './geo';
import type { AirportEnd, FlightRecord, RawTrack, TrackPoint } from './types';

export interface SegmentedTrack {
  track: RawTrack;
  /** Per point: index into `flights`, -1 = none (ground). */
  flightOf: Int32Array;
  flights: FlightRecord[];
}

const GAP_S = 1800;
const LOOKUP_KM = 5;
const LOW_FT = 3000;
const MS_PER_KT = 0.514444;

/** Whether an aircraft in the air at both points flew from one to the other, judged by the rounded values that the app will read. */
export function flown(from: TrackPoint, to: TrackPoint): boolean {
  const [a, b] = [quantise(from), quantise(to)];
  return flewAcross(haversineKm(a.lat, a.lon, b.lat, b.lon) * 1000, b.t - a.t, a.gsKt * MS_PER_KT, b.gsKt * MS_PER_KT);
}

/**
 * Finds an airport within 5 km when altitude is missing or less than 3,000 ft above it.
 * ground selects the confidence label; t is the endpoint time in Unix seconds.
 */
function lookup(airports: AirportIndex, p: TrackPoint, ground: boolean, t: number): AirportEnd {
  const ap = airports.nearest(p.lat, p.lon, LOOKUP_KM);
  if (ap && (p.altFt === null || p.altFt - ap[7] < LOW_FT)) {
    return { ap: ap[0], t, conf: ground ? 'ground' : 'inferred' };
  }
  return { ap: null, t, conf: 'unknown' };
}

/**
 * Groups a normalized track in time order into airborne runs. Ground points separate
 * flights; an airborne gap splits only when it exceeds 1,800 seconds and the
 * aircraft cannot have flown across it at its own speed. Returns the original track, flight records, and per-point flight
 * indices, with -1 for ground points. Endpoint times are the first/last airborne Unix
 * seconds; distance is rounded to kilometers and maximum altitude is in feet.
 * date is YYYY-MM-DD in UTC for flight IDs and hour indices, which are clamped to 0..23.
 * airlineIcaos limits airline recognition from callsigns to known ICAO prefixes.
 */
export function segmentFlights(
  track: RawTrack,
  date: string,
  airports: AirportIndex,
  airlineIcaos: Set<string>,
): SegmentedTrack {
  const pts = track.points;
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000;
  const hourOf = (t: number) => Math.min(23, Math.max(0, Math.floor((t - dayStart) / 3600)));
  const flightOf = new Int32Array(pts.length).fill(-1);
  const flights: FlightRecord[] = [];

  let i = 0;
  while (i < pts.length) {
    if (pts[i].ground) {
      i++;
      continue;
    }
    // Maximal airborne run, split where the aircraft must have been down in between.
    let j = i + 1;
    while (j < pts.length && !pts[j].ground) {
      if (pts[j].t - pts[j - 1].t > GAP_S && !flown(pts[j - 1], pts[j])) break;
      j++;
    }
    const first = i;
    const last = j - 1;
    const n = flights.length;
    let km = 0;
    let maxAltFt = 0;
    let cs: string | null = null;
    const hourSet = new Set<number>();
    for (let k = first; k <= last; k++) {
      const p = pts[k];
      flightOf[k] = n;
      if (k > first) km += haversineKm(pts[k - 1].lat, pts[k - 1].lon, p.lat, p.lon);
      if (p.altFt !== null && p.altFt > maxAltFt) maxAltFt = p.altFt;
      if (cs === null && p.cs) cs = p.cs;
      // Out of range for a whole hour, the flight is in that hour's file too.
      for (let h = hourOf(pts[Math.max(first, k - 1)].t); h <= hourOf(p.t); h++) hourSet.add(h);
    }
    const depGround = first > 0 && pts[first - 1].ground;
    const arrGround = j < pts.length && pts[j].ground;
    const dep = lookup(airports, depGround ? pts[first - 1] : pts[first], depGround, pts[first].t);
    const arr = lookup(airports, arrGround ? pts[j] : pts[last], arrGround, pts[last].t);
    const prefix = cs?.slice(0, 3) ?? '';
    flights.push({
      id: `${date}/${track.id}/${n + 1}`,
      icao24: track.id,
      cs,
      r: track.reg,
      ty: track.type,
      al: cs !== null && /^[A-Z]{3}\d/.test(cs) && airlineIcaos.has(prefix) ? prefix : null,
      dep,
      arr,
      km: Math.round(km),
      maxAltFt,
      hours: [...hourSet].sort((a, b) => a - b),
    });
    i = j;
  }
  return { track, flightOf, flights };
}
