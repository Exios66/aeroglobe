/**
 * How far from the truth the motion model puts an aircraft, up to an hour ahead, measured on a full day of raw traces
 * from adsb.lol.
 *
 * At a chosen instant the recording is cut, as if it had stopped there. Every aircraft in the air gets its reports up
 * to the cut, thinned exactly as the pipeline thins them for the app, and is projected from there. Its real position
 * at each horizon comes from the raw reports the model never saw.
 *
 * The raw archive is needed because the published files leave out reports on straight stretches, so they cannot tell a
 * straight flight from a gap in coverage.
 *
 * - Aircraft are chosen on what was known at the cut: in the air, fast enough to be flying, heard within 30 seconds.
 * - An aircraft counts at a horizon only if it was still in the air and heard within 30 seconds on both sides of it.
 *   That cannot be known at the cut, so the figures describe flights still under way. Those that had landed or were
 *   out of range are counted beside them, and so are those still flying that the app no longer shows: it expects an
 *   approach to land, and takes an aircraft off the globe where its descent should have ended.
 * - Two baselines are scored on the same aircraft: leaving it where it was last heard, and flying straight on at its last
 *   reported speed and heading.
 * - An aircraft takes part once per cut, so one that flew all day is in several cuts. The cuts are never pooled.
 */
import { simplifyTrack } from '../pipeline/simplify';
import { DEFAULT_SIMPLIFY, type RawTrack, type TrackPoint } from '../pipeline/types';
import { Fleet } from '../src/sim/fleet';
import { advance, distanceM, fromNormal, toNormal } from '../src/sim/geodesy';
import type { Flight, FlightTrackPoint } from '../src/types/flight';
import { medianInterval, quantile, shareWithin } from './statistics';

export type Method = 'model' | 'heldStill' | 'constantVelocity';
export const METHODS: Method[] = ['model', 'heldStill', 'constantVelocity'];

export const HORIZONS_MIN = [0.5, 1, 5, 15, 30, 60];
/** An aircraft last heard longer ago than this is not a fair test of where it goes next. */
const HEARD_S = 30;
/** 58 kt, below which the model does not project. */
const FLYING_KT = 58;

type Outcome = 'landed' | 'notHeard' | 'notShown' | Record<Method, number>;

/** One aircraft at one cut. */
export interface Trial {
  /** At or above `CRUISE_M` when last heard. */
  cruising: boolean;
  /** At each of `HORIZONS_MIN`. */
  outcomes: Outcome[];
}

/** 25,000 ft: above this most aircraft are airliners in cruise or close to it. */
const CRUISE_M = 7_600;

const FT = 1 / 3.28084;
const KT = 0.514444;

const toReport = (point: TrackPoint): FlightTrackPoint => ({
  longitude: point.lon,
  latitude: point.lat,
  altitude: point.ground ? 0 : (point.altFt ?? 0) * FT,
  timestamp: point.t,
  speed: point.gsKt * KT,
  heading: point.trk,
});

/** Index of the last point at or before a time, or -1. */
function lastAt(points: readonly TrackPoint[], time: number): number {
  let low = -1;
  let high = points.length;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (points[middle]!.t <= time) low = middle;
    else high = middle;
  }
  return low;
}

/** Where the aircraft really was: between two raw reports close to that time, or why that is not known. */
function truthAt(points: readonly TrackPoint[], cut: number, time: number): [lon: number, lat: number] | 'landed' | 'notHeard' {
  const at = lastAt(points, time);
  for (let i = cut + 1; i <= at; i++) if (points[i]!.ground) return 'landed';
  const [before, after] = [points[at], points[at + 1]];
  if (!before || time - before.t > HEARD_S) return 'notHeard';
  if (before.t === time) return [before.lon, before.lat];
  if (!after || after.ground || after.t - time > HEARD_S) return 'notHeard';
  const share = (time - before.t) / (after.t - before.t);
  const [a, b] = [toNormal(before.lon, before.lat), toNormal(after.lon, after.lat)];
  const mean = a.map((value, axis) => value + share * (b[axis]! - value));
  const length = Math.hypot(...mean);
  return fromNormal(mean[0]! / length, mean[1]! / length, mean[2]! / length);
}

/** Cuts one aircraft's day at a time in Unix seconds. Null when it was not flying then, or not heard. */
export function cutAt({ id, points }: Pick<RawTrack, 'id' | 'points'>, time: number): Trial | null {
  const cut = lastAt(points, time);
  const last = points[cut];
  if (!last || last.ground || last.gsKt < FLYING_KT || time - last.t > HEARD_S) return null;
  // Half an hour is more than the model looks back.
  const known = points.slice(Math.max(0, lastAt(points, time - 1800)), cut + 1);
  const track = simplifyTrack(known, DEFAULT_SIMPLIFY).map(toReport);
  const end = track[track.length - 1]!;
  const flight: Flight = {
    icao24: id, callsign: null, originCountry: '', longitude: end.longitude, latitude: end.latitude, baroAltitude: end.altitude,
    velocity: end.speed ?? null, trueTrack: end.heading ?? null, onGround: false, lastContact: end.timestamp, track,
  };
  const fleet = new Fleet([flight]);
  const outcomes = HORIZONS_MIN.map((minutes) => {
    const then = last.t + minutes * 60;
    const truth = truthAt(points, cut, then);
    if (typeof truth === 'string') return truth;
    const shown = fleet.sample(id, then, { project: true, horizonS: 3600 });
    if (!shown) return 'notShown';
    const start: [number, number] = [end.longitude, end.latitude];
    return {
      model: distanceM([shown.longitude, shown.latitude], truth),
      heldStill: distanceM(start, truth),
      constantVelocity: distanceM(straightOn(end, minutes * 60), truth),
    };
  });
  return { cruising: end.altitude >= CRUISE_M, outcomes };
}

/** Along the great circle at the last reported speed and heading. */
function straightOn({ longitude, latitude, speed = 0, heading = 0 }: FlightTrackPoint, seconds: number): [number, number] {
  return fromNormal(...advance(toNormal(longitude, latitude), heading, speed * seconds).normal);
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** The errors of one method over one group, in metres. */
export interface ErrorRow {
  group: 'all' | 'cruising';
  method: Method;
  n: number;
  medianM: number;
  /** 95% bootstrap interval of the median. */
  medianIntervalM: [low: number, high: number];
  p90M: number;
  within10km: number;
}

function errorRow(group: ErrorRow['group'], method: Method, errors: number[]): ErrorRow {
  const [low, high] = medianInterval(errors);
  return {
    group,
    method,
    n: errors.length,
    medianM: round(quantile(errors, 0.5), 0),
    medianIntervalM: [round(low, 0), round(high, 0)],
    p90M: round(quantile(errors, 0.9), 0),
    within10km: round(shareWithin(errors, 10_000), 3),
  };
}

export interface HorizonResult {
  minutes: number;
  landed: number;
  notHeard: number;
  notShown: number;
  rows: ErrorRow[];
}

/** One result for each horizon, over all the aircraft of one cut. */
export function scoreHorizons(trials: Trial[]): HorizonResult[] {
  return HORIZONS_MIN.map((minutes, i) => {
    const outcomes = trials.map((trial) => trial.outcomes[i]!);
    const errorsOf = (group: Trial[]) => group.map((trial) => trial.outcomes[i]!).filter((outcome) => typeof outcome !== 'string');
    const groups = [['all', errorsOf(trials)], ['cruising', errorsOf(trials.filter(({ cruising }) => cruising))]] as const;
    const count = (kind: Outcome) => outcomes.filter((outcome) => outcome === kind).length;
    return {
      minutes,
      landed: count('landed'),
      notHeard: count('notHeard'),
      notShown: count('notShown'),
      rows: groups.flatMap(([group, errors]) => (
        errors.length ? METHODS.map((method) => errorRow(group, method, errors.map((error) => error[method]))) : []
      )),
    };
  });
}
