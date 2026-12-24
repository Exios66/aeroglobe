import { operatorName } from '../search/match';
import type { AirlineRow, AirportRow } from '../services/staticData';
import type { Flight, FlightTrackPoint } from '../types/flight';
import { flightAtTime } from '../utils/playback';
import { DEG, distanceM, fromNormal, toNormal } from './geodesy';
import { between, SILENCE_LIMIT_S, stretchesOf, type Between } from './silence';
import { daylightAt, subsolarPoint, type Daylight } from './solar';
import { PROJECTION_HORIZON_S, type TimeWindow } from './timeWindow';

/** Readings above these are transponder errors, not airliners or business jets. */
const MAX_PLAUSIBLE_M = 15_500;
const MAX_PLAUSIBLE_MS = 340;
/** Below this, a high reading is more likely a bad altitude than an aircraft holding itself up. */
const MIN_SPEED_AT_HEIGHT_MS = 100;
/** Fast readings are only believed at jet cruising levels. */
const MIN_HEIGHT_AT_SPEED_M = 7_000;

/** Shannon and Gander oceanic airspace, roughly: where the North Atlantic tracks run. */
export const NORTH_ATLANTIC = { west: -52, east: -14, south: 42, north: 65 };

const CELL_DEG = 1.5;
const KERNEL_M = 130_000;
/** Aircraft within this distance of the peak belong to the busiest area. */
export const BUSIEST_RADIUS_M = 300_000;
const NAMING_RADIUS_M = 160_000;
/** An operator's three letters and a flight number, as against a private aircraft's registration. */
const AIRLINE_CALLSIGN = /^[A-Z]{3}\d/;
/** The tour runs the clock ten times as fast, so this is three minutes to read it in. */
const FOLLOW_S = 1800;

export interface BusiestArea {
  longitude: number;
  latitude: number;
  /** Aircraft within `BUSIEST_RADIUS_M` of that point. */
  count: number;
  /** City of the airport the name comes from; null without airport data. */
  city: string | null;
}

export interface DaylitFlight {
  flight: Flight;
  operator: string;
  /** Whether no other aircraft in daylight is faster, named operator or not. */
  fastest: boolean;
}

export interface SkyInsights {
  /** Unix milliseconds the numbers describe. */
  time: number;
  /** Every aircraft in the data, on the ground or not. */
  total: number;
  airborne: number;
  light: Record<Daylight, number>;
  highest: Flight | null;
  fastest: Flight | null;
  daylit: DaylitFlight | null;
  busiest: BusiestArea | null;
  northAtlantic: number;
  /** How many of those were out of range, between two reports. */
  northAtlanticUnheard: number;
}

/**
 * The instant a recording opens on: its last observation when most of what there is to see lies ahead of it, else
 * its first. Ninety seconds of landings are no reason to skip an hour of recording.
 */
export function openingTime({ start, recordedEnd, end }: TimeWindow): number {
  return end > recordedEnd && end - recordedEnd >= Math.min(PROJECTION_HORIZON_S * 1000, recordedEnd - start) ? recordedEnd : start;
}

/** The silence a time falls in, if it is long enough for the aircraft to be out of range, and the report nearest to it. */
function silenceAt(track: FlightTrackPoint[], seconds: number): { kind: Between; nearest: number; away: boolean } | null {
  const next = track.findIndex((point) => point.timestamp >= seconds);
  if (next < 1) return null;
  const [before, after] = [track[next - 1], track[next]];
  const kind = between(before, after);
  if (kind === 'followed') return null;
  const nearest = seconds - before.timestamp <= after.timestamp - seconds ? before.timestamp : after.timestamp;
  return { kind, nearest, away: Math.abs(seconds - nearest) > SILENCE_LIMIT_S };
}

/** Aircraft in the air at a time, placed where they were then. Those silent too long to be on the globe are left out. */
export function airborneAt(flights: Iterable<Flight>, timeMs: number): Flight[] {
  const seconds = timeMs / 1000;
  const time = new Date(timeMs);
  const airborne: Flight[] = [];
  for (const flight of flights) {
    const first = flight.track?.[0]?.timestamp ?? flight.lastContact;
    const last = flight.track?.[flight.track.length - 1]?.timestamp ?? flight.lastContact;
    if (first - seconds > SILENCE_LIMIT_S || seconds - last > SILENCE_LIMIT_S) continue;
    const silence = silenceAt(flight.track ?? [], seconds);
    const lost = silence?.kind === 'unknown';
    if (lost && silence.away) continue;
    // As on the globe, it is held at the nearer report when nothing is known of the time between the two.
    const then = flightAtTime(flight, lost ? new Date(silence.nearest * 1000) : time);
    // The flag describes the last observation; before that, the altitude tells when it was down.
    const flying = seconds < last && (flight.track?.length ?? 0) > 1 ? (then.baroAltitude ?? 0) > 0 : !flight.onGround;
    if (flying) airborne.push(then);
  }
  return airborne;
}

export function lightSplit(airborne: Flight[], timeMs: number): Record<Daylight, number> {
  const split: Record<Daylight, number> = { day: 0, twilight: 0, night: 0 };
  for (const flight of airborne) {
    split[daylightAt(flight.longitude, flight.latitude, flight.baroAltitude ?? 0, timeMs)] += 1;
  }
  return split;
}

function plausible(flight: Flight): boolean {
  const altitude = flight.baroAltitude;
  const speed = flight.velocity;
  return altitude != null && speed != null && altitude <= MAX_PLAUSIBLE_M && speed <= MAX_PLAUSIBLE_MS;
}

function best(flights: Flight[], accept: (flight: Flight) => boolean, score: (flight: Flight) => number): Flight | null {
  let winner: Flight | null = null;
  for (const flight of flights) {
    if (!plausible(flight) || !accept(flight)) continue;
    if (!winner || score(flight) > score(winner)) winner = flight;
  }
  return winner;
}

export function highestFlight(airborne: Flight[]): Flight | null {
  return best(airborne, (flight) => flight.velocity! >= MIN_SPEED_AT_HEIGHT_MS, (flight) => flight.baroAltitude!);
}

export function fastestFlight(airborne: Flight[]): Flight | null {
  return best(airborne, (flight) => flight.baroAltitude! >= MIN_HEIGHT_AT_SPEED_M, (flight) => flight.velocity!);
}

/** Those that go on being heard for a while, or until the recording ends, so that a camera can follow them. */
function followable(airborne: Flight[], timeMs: number): Flight[] {
  const endOf = (flight: Flight) => flight.track?.at(-1)?.timestamp ?? flight.lastContact;
  const recordedEnd = airborne.reduce((latest, flight) => Math.max(latest, endOf(flight)), 0);
  const until = Math.min(timeMs / 1000 + FOLLOW_S, recordedEnd - SILENCE_LIMIT_S);
  return airborne.filter((flight) => {
    const heard = stretchesOf(flight.track ?? []).find(({ points }) => points[points.length - 1].timestamp * 1000 >= timeMs);
    return heard ? !heard.crossing && heard.points[heard.points.length - 1].timestamp >= until : endOf(flight) >= until;
  });
}

/** The fastest flight of a known operator in full daylight, where there is something to see behind it. */
export function daylitFlight(airborne: Flight[], timeMs: number, airlines: Map<string, AirlineRow>): DaylitFlight | null {
  const inDaylight = airborne.filter(({ longitude, latitude, baroAltitude }) => (
    daylightAt(longitude, latitude, baroAltitude ?? 0, timeMs) === 'day'
  ));
  const flight = fastestFlight(followable(inDaylight.filter((candidate) => operatorName(candidate, airlines)), timeMs));
  if (!flight) return null;
  return { flight, operator: operatorName(flight, airlines)!, fastest: flight === fastestFlight(inDaylight) };
}

export function overNorthAtlantic(airborne: Flight[]): Flight[] {
  const { west, east, south, north } = NORTH_ATLANTIC;
  return airborne.filter(({ longitude, latitude }) => (
    longitude >= west && longitude <= east && latitude >= south && latitude <= north
  ));
}

/**
 * The densest patch of sky. Aircraft are binned on a coarse grid and every occupied cell is scored
 * by its neighbours, weighted by true distance, so cells near the poles are not favoured for being
 * small.
 */
export function busiestArea(airborne: Flight[], airports: Iterable<AirportRow> = []): BusiestArea | null {
  if (!airborne.length) return null;
  const columns = Math.round(360 / CELL_DEG);
  const rows = Math.round(180 / CELL_DEG);
  const cells = new Float64Array(columns * rows);
  for (const { longitude, latitude } of airborne) {
    const column = Math.floor((((longitude + 180) % 360 + 360) % 360) / CELL_DEG) % columns;
    const row = Math.min(rows - 1, Math.max(0, Math.floor((latitude + 90) / CELL_DEG)));
    cells[row * columns + column] += 1;
  }

  const cellRadiusM = CELL_DEG * 111_195;
  const reach = Math.ceil((2.5 * KERNEL_M) / cellRadiusM);
  let peak = -1;
  let peakScore = 0;
  for (let index = 0; index < cells.length; index++) {
    if (!cells[index]) continue;
    const row = Math.floor(index / columns);
    let score = 0;
    for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++) {
      const squeeze = Math.max(0.15, Math.cos(((r + 0.5) * CELL_DEG - 90) * DEG));
      const across = Math.min(columns >> 1, Math.ceil(reach / squeeze));
      const dy = (r - row) * cellRadiusM;
      for (let c = -across; c <= across; c++) {
        const count = cells[r * columns + ((index % columns) + c + columns) % columns];
        if (!count) continue;
        const dx = c * cellRadiusM * squeeze;
        score += count * Math.exp(-(dx * dx + dy * dy) / (2 * KERNEL_M * KERNEL_M));
      }
    }
    if (score > peakScore) {
      peakScore = score;
      peak = index;
    }
  }

  const seed: [number, number] = [
    ((peak % columns) + 0.5) * CELL_DEG - 180,
    (Math.floor(peak / columns) + 0.5) * CELL_DEG - 90,
  ];
  // The mean of the aircraft around the peak, taken on the sphere, is a better centre than its cell.
  const sum = [0, 0, 0];
  for (const { longitude, latitude } of airborne) {
    if (distanceM(seed, [longitude, latitude]) > 1.5 * KERNEL_M) continue;
    toNormal(longitude, latitude).forEach((value, axis) => { sum[axis] += value; });
  }
  const [longitude, latitude] = Math.hypot(...sum) > 0 ? fromNormal(sum[0], sum[1], sum[2]) : seed;
  const near = airborne.filter((flight) => distanceM([longitude, latitude], [flight.longitude, flight.latitude]) <= BUSIEST_RADIUS_M);
  return { longitude, latitude, count: near.length, city: nameArea([longitude, latitude], near, airports) };
}

/**
 * Names a place after the city whose airports have the most low airline traffic around them, so a
 * metropolis is not called by the airfield that happens to be closest or has the most private flights.
 */
function nameArea(centre: [number, number], near: Flight[], airports: Iterable<AirportRow>): string | null {
  const allLow = near.filter((flight) => (flight.baroAltitude ?? 0) < 4_000);
  const airlinesLow = allLow.filter((flight) => AIRLINE_CALLSIGN.test(flight.callsign ?? ''));
  const low = airlinesLow.length ? airlinesLow : allLow;
  const scores = new Map<string, number>();
  let closest: { city: string; distance: number } | null = null;
  for (const [, iata, , city, , lat, lon] of airports) {
    if (!iata || !city) continue;
    const distance = distanceM(centre, [lon, lat]);
    if (!closest || distance < closest.distance) closest = { city, distance };
    if (distance > NAMING_RADIUS_M) continue;
    const score = low.reduce((total, flight) => (
      total + Math.exp(-((distanceM([lon, lat], [flight.longitude, flight.latitude]) / 25_000) ** 2))
    ), 0);
    scores.set(city, (scores.get(city) ?? 0) + score);
  }
  const [busiest] = [...scores].sort((a, b) => b[1] - a[1]);
  return busiest?.[1] >= 1 ? busiest[0] : closest?.city ?? null;
}

/**
 * Where the line between day and night crosses a latitude: `dusk` has the Sun setting, `dawn`
 * rising. Null inside a polar day or night.
 */
export function terminatorLongitude(latitude: number, timeMs: number, edge: 'dusk' | 'dawn'): number | null {
  const [sunLongitude, declination] = subsolarPoint(timeMs);
  const cosine = -Math.tan(latitude * DEG) * Math.tan(declination * DEG);
  if (Math.abs(cosine) >= 1) return null;
  const hourAngle = Math.acos(cosine) / DEG;
  const longitude = sunLongitude + (edge === 'dusk' ? hourAngle : -hourAngle);
  return ((longitude + 540) % 360) - 180;
}

/** Every number the introduction and the tour quote, for one instant. */
export function skyInsights(
  flights: Iterable<Flight>, timeMs: number, airports: Iterable<AirportRow> = [], airlines: Map<string, AirlineRow> = new Map(),
): SkyInsights {
  const all = [...flights];
  const airborne = airborneAt(all, timeMs);
  const atlantic = overNorthAtlantic(airborne);
  return {
    time: timeMs,
    total: all.length,
    airborne: airborne.length,
    light: lightSplit(airborne, timeMs),
    highest: highestFlight(airborne),
    fastest: fastestFlight(airborne),
    daylit: daylitFlight(airborne, timeMs, airlines),
    busiest: busiestArea(airborne, airports),
    northAtlantic: atlantic.length,
    northAtlanticUnheard: atlantic.filter((flight) => silenceAt(flight.track ?? [], timeMs / 1000)?.away).length,
  };
}
