/**
 * How far from the truth the motion model puts an aircraft, measured on the recording itself.
 *
 * The design is a hold-out. For each aircraft, hide its last report, give the model only the earlier
 * reports a test allows, ask it for the position at the time of the hidden one, and measure the distance
 * between the two along the ground. The model is a set of rules with constants set by hand, and nothing is fitted
 * here, so there is no training set to keep apart. One rule was changed because of this test: aircraft on their
 * approach used to be held still. Their new rule uses the standard 3 degree slope, not a fitted one, but the
 * figures after the change are not an independent check of it.
 *
 * - From one report: the model sees the first report only. Every aircraft with two or more reports can take
 *   part, and the gap is about half a minute. One report shows no turn and no climb, so here the model
 *   is constant velocity along a great circle, except that an approach stops where it lands. A good result says
 *   nothing about how it handles turns.
 * - From two reports: aircraft with exactly three. The model sees two and predicts the third, about seven
 *   seconds later. This is the only test of the turn model, and it is short.
 *
 * Each result is set beside two baselines: leaving the aircraft where it was last seen, and carrying on at the
 * last reported speed and heading.
 *
 * What it does not show:
 *
 * - Anything beyond the gaps tested. The app projects for up to an hour, and no error at that range is known.
 * - Other days, times or places. It is one recording, and the bootstrap intervals describe chance in which
 *   aircraft were in it, not how another day would differ.
 * - Errors much smaller than the data's own. Times are whole seconds, and two rounded times put an aircraft
 *   at cruise about 70 m out along its path in the median. Headings are whole degrees.
 * - Vertical error. Distances are horizontal.
 * - A fair contest, in the second test: the pipeline keeps a middle report only if it lies off the straight line
 *   from the first to the last, and the last is the hidden one. Most cases where flying straight on would have
 *   worked are therefore missing, which favors the turn model.
 *
 * The model declines to project a few aircraft, those too slow to be flying normally, and shows them where they
 * were. Leaving those out would flatter the result, so every test is scored for all airborne aircraft
 * as well as for the ones projected.
 */
import { Fleet, PROJECTED, SILENCE_LIMIT_S } from '../src/sim/fleet';
import { advance, distanceM, fromNormal, headingDelta, toNormal } from '../src/sim/geodesy';
import type { Flight, FlightTrackPoint } from '../src/types/flight';
import { medianInterval, quantile, shareWithin } from './statistics';

export type Method = 'model' | 'heldStill' | 'constantVelocity';

export interface HoldOutDesign {
  /** Reports the model is given, counted from the first. The last report of the track is always the hidden one. */
  known: number;
  /** Take only aircraft with at least, and at most, this many reports. */
  reports: [min: number, max: number];
  /** Seconds from the last known report to the hidden one, so that a result belongs to one length of time. */
  gapS: [min: number, max: number];
}

export const FROM_ONE_REPORT: HoldOutDesign = { known: 1, reports: [2, Infinity], gapS: [20, 40] };
export const FROM_TWO_REPORTS: HoldOutDesign = { known: 2, reports: [3, 3], gapS: [1, 10] };

/** One aircraft's hidden report and how far each method was from it. */
export interface Trial {
  gapS: number;
  /** In the last known report. */
  altitudeM: number;
  /** Between the last known report and the hidden one. Not known to the model; used only to group results. */
  headingChangeDeg: number;
  /** False when the model declined to project and left the aircraft where it was. */
  projected: boolean;
  /** True when the known reports showed the model a turn. */
  turnKnown: boolean;
  errorM: Record<Method, number>;
}

/** Aircraft left out of a test, by the first reason that applied. */
export interface Exclusions {
  /** Too few reports, or for the second test not exactly three. */
  reports: number;
  /** On the ground in a known report. */
  onGround: number;
  gap: number;
  /** The model had taken the aircraft off the globe by then, so there is no position to score. */
  notShown: number;
}

const positionOf = ({ longitude, latitude }: FlightTrackPoint): [number, number] => [longitude, latitude];

/**
 * The aircraft as the app would hold it had the recording stopped at the last of these reports. It is built from
 * the reports alone, because the state fields of a loaded flight repeat its last report, the one being hidden.
 */
function flightUpTo(icao24: string, reports: FlightTrackPoint[]): Flight {
  const last = reports[reports.length - 1];
  return {
    icao24,
    callsign: null,
    originCountry: '',
    longitude: last.longitude,
    latitude: last.latitude,
    baroAltitude: last.altitude,
    velocity: last.speed ?? null,
    trueTrack: last.heading ?? null,
    onGround: last.altitude <= 0,
    lastContact: last.timestamp,
    track: reports,
  };
}

/** Straight on along the great circle at the last reported speed and heading. */
function constantVelocity(from: FlightTrackPoint, seconds: number): [number, number] {
  const distance = (from.speed ?? 0) * seconds;
  return fromNormal(...advance(toNormal(...positionOf(from)), from.heading ?? 0, distance).normal);
}

function runTrial(icao24: string, known: FlightTrackPoint[], hidden: FlightTrackPoint): Trial | null {
  // A fleet of its own: the model stops projecting aircraft that fell silent before the rest of a fleet.
  const fleet = new Fleet([flightUpTo(icao24, known)]);
  const predicted = fleet.sample(icao24, hidden.timestamp, { project: true, horizonS: 3600 });
  if (!predicted) return null;
  const last = known[known.length - 1];
  const gapS = hidden.timestamp - last.timestamp;
  const truth = positionOf(hidden);
  return {
    gapS,
    altitudeM: last.altitude,
    headingChangeDeg: Math.abs(headingDelta(last.heading ?? 0, hidden.heading ?? 0)),
    projected: predicted.source === PROJECTED,
    // Read at the last known report: a projection that has touched down by the hidden one has leveled its wings.
    turnKnown: fleet.sample(icao24, last.timestamp, { project: true, horizonS: 3600 })?.bankDeg !== 0,
    errorM: {
      model: distanceM([predicted.longitude, predicted.latitude], truth),
      heldStill: distanceM(positionOf(last), truth),
      constantVelocity: distanceM(constantVelocity(last, gapS), truth),
    },
  };
}

/** Runs one test over a recording, and counts the aircraft that could not take part. */
export function holdOut(flights: readonly Flight[], design: HoldOutDesign): { trials: Trial[]; excluded: Exclusions } {
  const trials: Trial[] = [];
  const excluded: Exclusions = { reports: 0, onGround: 0, gap: 0, notShown: 0 };
  for (const { icao24, track = [] } of flights) {
    const known = track.slice(0, design.known);
    const hidden = track[track.length - 1];
    if (track.length < design.reports[0] || track.length > design.reports[1]) {
      excluded.reports++;
      continue;
    }
    // Judged on the known reports only. Leaving out aircraft that then landed would be choosing by the outcome.
    if (known.some(({ altitude }) => altitude <= 0)) {
      excluded.onGround++;
      continue;
    }
    const gapS = hidden.timestamp - known[known.length - 1].timestamp;
    if (gapS < design.gapS[0] || gapS > design.gapS[1]) {
      excluded.gap++;
      continue;
    }
    const trial = runTrial(icao24, known, hidden);
    if (trial) trials.push(trial);
    else excluded.notShown++;
  }
  return { trials, excluded };
}

/** Errors of one method over one group of aircraft. Distances in metres. */
export interface ErrorRow {
  group: string;
  method: Method;
  n: number;
  medianM: number;
  /** 95% bootstrap interval of the median. */
  medianIntervalM: [low: number, high: number];
  p90M: number;
  p95M: number;
  /** Shares from 0 to 1. */
  within500m: number;
  within1km: number;
}

const LOW_M = 3_000;
/** 25,000 ft: above this most aircraft are airliners in cruise or close to it. */
const CRUISE_M = 7_600;
const TURN_DEG = 5;

type Group = [name: string, contains: (trial: Trial) => boolean];

export const EVERYONE: Group[] = [['all', () => true]];
export const BY_ALTITUDE_AND_TURN: Group[] = [
  ...EVERYONE,
  ['below 3,000 m', ({ altitudeM }) => altitudeM < LOW_M],
  ['3,000 to 7,600 m', ({ altitudeM }) => altitudeM >= LOW_M && altitudeM < CRUISE_M],
  ['7,600 m and above', ({ altitudeM }) => altitudeM >= CRUISE_M],
  ['heading changed by 5° or more', ({ headingChangeDeg }) => headingChangeDeg >= TURN_DEG],
  ['heading changed by less than 5°', ({ headingChangeDeg }) => headingChangeDeg < TURN_DEG],
];

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function errorRow(group: string, method: Method, errors: number[]): ErrorRow {
  const [low, high] = medianInterval(errors);
  return {
    group,
    method,
    n: errors.length,
    medianM: round(quantile(errors, 0.5), 1),
    medianIntervalM: [round(low, 1), round(high, 1)],
    p90M: round(quantile(errors, 0.9), 0),
    p95M: round(quantile(errors, 0.95), 0),
    within500m: round(shareWithin(errors, 500), 3),
    within1km: round(shareWithin(errors, 1000), 3),
  };
}

/** One row for each group that has aircraft and each method. */
export function score(trials: Trial[], methods: Method[], groups: Group[] = BY_ALTITUDE_AND_TURN): ErrorRow[] {
  return groups.flatMap(([group, contains]) => {
    const members = trials.filter(contains);
    return members.length ? methods.map((method) => errorRow(group, method, members.map(({ errorM }) => errorM[method]))) : [];
  });
}

/** The model against constant velocity on the same aircraft, which is a sharper comparison than two medians. */
export interface PairedGain {
  n: number;
  modelCloser: number;
  /** Median over aircraft of the error constant velocity made less the error the model made. */
  medianGainM: number;
  medianGainIntervalM: [low: number, high: number];
}

export function gainOverConstantVelocity(trials: Trial[]): PairedGain {
  const gains = trials.map(({ errorM }) => errorM.constantVelocity - errorM.model);
  const [low, high] = medianInterval(gains);
  return {
    n: gains.length,
    modelCloser: gains.filter((gain) => gain > 0).length,
    medianGainM: round(quantile(gains, 0.5), 1),
    medianGainIntervalM: [round(low, 1), round(high, 1)],
  };
}

export interface RecordingQuality {
  aircraft: number;
  reports: number;
  /** Seen once: placed, but with no movement to check. */
  singleReport: number;
  /** Silent for longer than the model's limit when the recording ended, so not shown then. */
  silentAtEnd: number;
  /** Pairs of consecutive reports of one aircraft. */
  segments: number;
  /** Segments whose distance and time imply more than `IMPLAUSIBLE_MS`. Position or time may be at fault. */
  implausibleSegments: number;
  aircraftWithImplausibleSegments: number;
  /** Reports that state more than `IMPLAUSIBLE_MS`. The model treats these speeds as missing. */
  implausibleReportedSpeeds: number;
}

/** The speed above which the motion model distrusts a report (`MAX_SPEED_MS` in `src/sim/fleet.ts`). */
export const IMPLAUSIBLE_MS = 350;

export function recordingQuality(flights: readonly Flight[]): RecordingQuality {
  const tracks = flights.map(({ track = [] }) => track).filter((track) => track.length > 0);
  const lastSeen = tracks.map((track) => track[track.length - 1].timestamp);
  const end = lastSeen.reduce((latest, time) => Math.max(latest, time), -Infinity);
  const implausible = tracks.map((track) => track.slice(1).filter((point, i) => (
    distanceM(positionOf(track[i]), positionOf(point)) / (point.timestamp - track[i].timestamp) > IMPLAUSIBLE_MS
  )).length);
  const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);
  return {
    aircraft: tracks.length,
    reports: sum(tracks.map((track) => track.length)),
    singleReport: tracks.filter((track) => track.length === 1).length,
    silentAtEnd: lastSeen.filter((time) => end - time > SILENCE_LIMIT_S).length,
    segments: sum(tracks.map((track) => track.length - 1)),
    implausibleSegments: sum(implausible),
    aircraftWithImplausibleSegments: implausible.filter((count) => count > 0).length,
    implausibleReportedSpeeds: sum(tracks.map((track) => track.filter(({ speed = 0 }) => speed > IMPLAUSIBLE_MS).length)),
  };
}
