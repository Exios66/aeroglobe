import { standardAtmosphere } from '../../src/sim/atmosphere';
import {
  advance, DEG, distanceM, EARTH_RADIUS_M, fromNormal, headingDelta, headingOf, normalizeDegrees, toNormal, type Vec3,
} from '../../src/sim/geodesy';
import type { AircraftType } from './world';

export interface Airport {
  icao: string;
  country: string;
  lon: number;
  lat: number;
  elevFt: number;
}

/** One simulated observation. Time is in seconds from the moment the aircraft leaves its gate. */
export interface SimPoint {
  t: number;
  lon: number;
  lat: number;
  /** Null on the ground. */
  altFt: number | null;
  gsKt: number;
  trk: number;
}

const FT = 0.3048;
const KT = 0.514444;
/** Metres east and north of an airport. */
type Local = [number, number];

const TAXI_MS = 9;
const TAKEOFF_ACCELERATION = 1.9;
const AIRBORNE_ACCELERATION = 0.5;
const LANDING_DECELERATION = 1.9;
/** The runway is centred near the airport's reference point; the aircraft lifts off or touches down there. */
const RUNWAY_HALF_M = 1500;

const along = (heading: number, distance: number): Local => [
  Math.sin(heading * DEG) * distance,
  Math.cos(heading * DEG) * distance,
];
const plus = (a: Local, b: Local): Local => [a[0] + b[0], a[1] + b[1]];

/** Azimuthal equidistant: distance and bearing from the airport are exact. */
function fromLocal(airport: Airport, [east, north]: Local): Vec3 {
  return advance(toNormal(airport.lon, airport.lat), Math.atan2(east, north) / DEG, Math.hypot(east, north)).normal;
}

function bearing(from: Vec3, to: Vec3): number {
  const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  return headingOf(from, [to[0] - dot * from[0], to[1] - dot * from[1], to[2] - dot * from[2]]);
}

function toLocal(airport: Airport, n: Vec3): Local {
  const [lon, lat] = fromNormal(...n);
  return along(bearing(toNormal(airport.lon, airport.lat), n), distanceM([airport.lon, airport.lat], [lon, lat]));
}

/** Runway direction, 0 to 179 degrees. Made up, but always the same for one airport. */
function runwayHeading(airport: Airport): number {
  let hash = 0;
  for (const letter of airport.icao) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return hash % 180;
}

/** The end of the airport's runway that points most nearly along a course. */
function runwayFor(airport: Airport, course: number): number {
  const heading = runwayHeading(airport);
  return Math.abs(headingDelta(course, heading)) <= 90 ? heading : heading + 180;
}

/** Replaces each corner of a path with an arc of up to the given radius, so aircraft turn instead of pivoting. */
function roundCorners(points: Local[], radii: number[]): Local[] {
  const out: Local[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i];
    const back: Local = [points[i - 1][0] - corner[0], points[i - 1][1] - corner[1]];
    const ahead: Local = [points[i + 1][0] - corner[0], points[i + 1][1] - corner[1]];
    const backM = Math.hypot(...back);
    const aheadM = Math.hypot(...ahead);
    const inbound = Math.atan2(-back[0], -back[1]) / DEG;
    const turn = headingDelta(inbound, Math.atan2(ahead[0], ahead[1]) / DEG);
    const halfTan = Math.tan(Math.abs(turn) / 2 * DEG);
    if (halfTan < 0.01) {
      out.push(corner);
      continue;
    }
    const cut = Math.min(radii[i - 1] * halfTan, backM * 0.48, aheadM * 0.48);
    const radius = cut / halfTan;
    let at: Local = plus(corner, [back[0] / backM * cut, back[1] / backM * cut]);
    out.push(at);
    const steps = Math.ceil(Math.abs(turn) / 3);
    const step = turn / steps;
    const chord = 2 * radius * Math.sin(Math.abs(step) / 2 * DEG);
    for (let k = 0; k < steps; k++) {
      at = plus(at, along(inbound + step * (k + 0.5), chord));
      out.push(at);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Runway to runway: straight out, two turns on to course, a slightly bent great circle, two turns on to final. */
function flightPath(from: Airport, to: Airport, random: () => number): { path: Vec3[]; departure: number; arrival: number } {
  const a = toNormal(from.lon, from.lat);
  const b = toNormal(to.lon, to.lat);
  const total = distanceM([from.lon, from.lat], [to.lon, to.lat]);
  const start = bearing(a, b);
  const jitter = (range: number) => (random() * 2 - 1) * range;
  // Aircraft on the same route keep a little apart, as they do on different days' tracks.
  const bow = Math.max(-140_000, Math.min(140_000, total * jitter(0.022)));
  const sway = total * jitter(0.007);
  const route = (distance: number): Vec3 => {
    const f = distance / total;
    const on = advance(a, start, distance);
    const offset = bow * Math.sin(Math.PI * f) + sway * Math.sin(2 * Math.PI * f);
    return advance(on.normal, on.heading + 90, offset).normal;
  };

  const departure = runwayFor(from, start);
  const course = bearing(b, a) + 180;
  const arrival = runwayFor(to, course);
  const spacing = 25_000;
  const joinM = 100_000;
  const leaveM = total - 115_000;
  const outbound = roundCorners([
    along(departure, -RUNWAY_HALF_M),
    along(departure, 9000 + random() * 5000),
    along(start + jitter(14), 45_000),
    toLocal(from, route(joinM)),
    toLocal(from, route(joinM + spacing)),
  ], [5200, 14_000, 20_000]);
  const inbound = roundCorners([
    toLocal(to, route(leaveM - spacing)),
    toLocal(to, route(leaveM)),
    along(course + 180 + jitter(16), 60_000),
    along(arrival + 180, 17_000 + random() * 4000),
    along(arrival, RUNWAY_HALF_M),
  ], [20_000, 14_000, 5200]);

  const path = outbound.map((point) => fromLocal(from, point));
  const first = joinM + spacing;
  const last = leaveM - spacing;
  const legs = Math.max(1, Math.round((last - first) / spacing));
  for (let i = 1; i < legs; i++) path.push(route(first + (last - first) * i / legs));
  for (const point of inbound) path.push(fromLocal(to, point));
  return { path, departure, arrival };
}

/** Walks a path by distance. Distances asked for must not decrease. */
function walker(path: Vec3[]): { lengthM: number; at: (distance: number) => { lon: number; lat: number; trk: number } } {
  const reached = [0];
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1], path[i]];
    reached.push(reached[i - 1] + 2 * EARTH_RADIUS_M * Math.asin(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 2));
  }
  let i = 1;
  return {
    lengthM: reached[reached.length - 1],
    at: (distance) => {
      while (i < path.length - 1 && reached[i] < distance) i++;
      const heading = bearing(path[i - 1], path[i]);
      const point = advance(path[i - 1], heading, Math.min(distance, reached[i]) - reached[i - 1]);
      const [lon, lat] = fromNormal(...point.normal);
      return { lon, lat, trk: point.heading };
    },
  };
}

/** Eastward wind in knots: a jet stream in each hemisphere's middle latitudes and light trade winds between. */
function eastwardWindKt(latDeg: number, altFt: number): number {
  const jet = 48 * Math.exp(-(((Math.abs(latDeg) - 42) / 13) ** 2));
  const trades = -14 * Math.exp(-((latDeg / 14) ** 2));
  return (jet + trades) * Math.min(1, altFt / 36_000);
}

/** Highest altitude allowed at a distance from touchdown: three degrees at the end, with a level stretch before it. */
function descentLimitFt(distanceLeftM: number, elevFt: number): number {
  const km = distanceLeftM / 1000;
  const above = km < 17 ? km * 172 : km < 25 ? 2924 : 2924 + (km - 25) * 152;
  return elevFt + Math.max(0, above);
}

/** Interpolates in a table of [x, y] rows sorted by x, holding the end values. */
function lookup(table: readonly (readonly [number, number])[], x: number): number {
  const i = table.findIndex((row) => row[0] >= x);
  if (i < 0) return table[table.length - 1][1];
  if (i === 0) return table[0][1];
  const [[x0, y0], [x1, y1]] = [table[i - 1], table[i]];
  return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
}

/** True airspeed, in m/s, for the current altitude and distances from the runways. */
function targetSpeed(type: AircraftType, altFt: number, distanceLeftM: number): number {
  const air = standardAtmosphere(altFt * FT);
  const slow = Math.min(250, type.climbKt);
  const scheduled = altFt < 10_000 ? slow : lookup([[10_000, slow], [13_000, type.climbKt]], altFt);
  const approach = lookup([
    [7, type.approachKt], [16, Math.min(slow, type.approachKt + 35)], [30, Math.min(slow, 210)], [60, slow], [90, type.climbKt],
  ], distanceLeftM / 1000);
  const indicated = Math.min(scheduled, approach) * KT;
  return Math.min(indicated * Math.sqrt(1.225 / air.densityKgM3), type.cruiseMach * air.speedOfSoundMs);
}

/** Final cruise level for a flight: odd thousands of feet eastbound and even westbound, as high as distance and type allow. */
function cruiseLevelFt(type: AircraftType, distanceKm: number, course: number, random: () => number): number {
  const top = Math.min(type.ceilingFt, 41_000, 11_000 + distanceKm * 34);
  const eastbound = normalizeDegrees(course) < 180;
  const levels: number[] = [];
  for (let ft = eastbound ? 17_000 : 16_000; ft <= top; ft += 2000) levels.push(ft);
  return levels[Math.max(0, levels.length - 1 - Math.floor(random() ** 1.5 * 3))];
}

/** Between the stand and one end of the runway, by way of a parallel taxiway. */
function taxiRoute(airport: Airport, runway: number, end: number, stand: number): Vec3[] {
  const taxiway = 420;
  return [
    along(runway, end),
    plus(along(runway, end), along(runway + 90, taxiway)),
    plus(along(runway, stand), along(runway + 90, taxiway)),
    plus(along(runway, stand), along(runway + 90, 1000)),
  ].map((point) => fromLocal(airport, point));
}

/** Points along a taxi route, starting at a time in seconds, ending stationary or at the runway. */
function taxi(route: Vec3[], start: number): SimPoint[] {
  const walk = walker(route);
  const seconds = walk.lengthM / TAXI_MS;
  const out: SimPoint[] = [];
  for (let t = 0; t < seconds; t += 15) {
    out.push({ t: start + t, ...walk.at(t * TAXI_MS), altFt: null, gsKt: TAXI_MS / KT });
  }
  return [...out, { t: start + seconds, ...walk.at(walk.lengthM), altFt: null, gsKt: 0 }];
}

/**
 * Flies one leg from gate to gate. The same random sequence gives the same flight.
 *
 * The aircraft accelerates along the runway, climbs at a rate that falls with altitude, cruises at a
 * constant Mach number with step climbs on long legs, and follows a descent path worked back from the
 * runway. Ground speed includes a simple prevailing wind.
 */
export function simulateLeg(from: Airport, to: Airport, type: AircraftType, random: () => number): SimPoint[] {
  const { path, departure, arrival } = flightPath(from, to, random);
  const walk = walker(path);
  const km = walk.lengthM / 1000;
  const cruise = cruiseLevelFt(type, km, bearing(toNormal(from.lon, from.lat), toNormal(to.lon, to.lat)), random);
  const steps = km > 9000 ? 2 : km > 4500 ? 1 : 0;

  const out = taxi(taxiRoute(from, departure, -RUNWAY_HALF_M, (random() - 0.5) * 1200).reverse(), 0);
  // It starts from rest, so an aircraft parked between two legs does not seem to gather speed at the stand.
  out[0].gsKt = 0;
  let t = Math.ceil(out[out.length - 1].t) + 20 + Math.floor(random() * 100);
  let s = 0;
  let speed = 0;
  let altFt = from.elevFt;
  let airborne = false;
  const rotate = (type.approachKt + 8) * KT * Math.sqrt(1.225 / standardAtmosphere(from.elevFt * FT).densityKgM3);
  const touchdown = walk.lengthM - RUNWAY_HALF_M;

  while (s < touchdown) {
    const place = walk.at(s);
    const wind = airborne ? eastwardWindKt(place.lat, altFt) * KT * Math.sin(place.trk * DEG) : 0;
    const ground = speed + wind;
    out.push({ t, lon: place.lon, lat: place.lat, altFt: airborne ? altFt : null, gsKt: ground / KT, trk: place.trk });

    const left = touchdown - s;
    const dt = !airborne ? 4 : altFt < 15_000 || left < 120_000 ? 5 : 20;
    s += ground * dt + (airborne ? 0 : TAKEOFF_ACCELERATION * dt * dt / 2);
    t += dt;
    if (!airborne) {
      speed += TAKEOFF_ACCELERATION * dt;
      airborne = speed >= rotate;
      continue;
    }
    const level = cruise - 2000 * Math.max(0, steps - Math.floor(s / walk.lengthM * (steps + 1)));
    const climb = type.climbFpm * (1 - 0.72 * altFt / type.ceilingFt) * dt / 60;
    altFt = Math.min(level, altFt + climb, Math.max(to.elevFt, descentLimitFt(touchdown - s, to.elevFt)));
    const target = targetSpeed(type, altFt, touchdown - s);
    speed = target > speed ? Math.min(target, speed + AIRBORNE_ACCELERATION * dt) : Math.max(target, speed - 1.2 * dt);
  }

  for (; speed > TAXI_MS && s < walk.lengthM; t += 4) {
    const place = walk.at(s);
    out.push({ t, lon: place.lon, lat: place.lat, altFt: null, gsKt: speed / KT, trk: place.trk });
    s += speed * 4;
    speed -= LANDING_DECELERATION * 4;
  }
  out.push(...taxi(taxiRoute(to, arrival, RUNWAY_HALF_M, (random() - 0.5) * 1200), t + 5));
  return out;
}
