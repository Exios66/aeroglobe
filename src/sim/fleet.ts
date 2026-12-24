import type { Flight, FlightTrackPoint } from '../types/flight';
import {
  advance, DEG, EARTH_RADIUS_M, fromNormal, headingDelta, headingOf, normalizeDegrees, toNormal, writeEcef, type Vec3,
} from './geodesy';
import { between, SILENCE_LIMIT_S } from './silence';

/** Why an aircraft is where it is drawn. Only `RECORDED` positions were observed. */
export const HIDDEN = 0;
export const RECORDED = 1;
export const PROJECTED = 2;

export interface EvaluateOptions {
  /** Carry aircraft past their last observation by dead reckoning. */
  project: boolean;
  /** How far past the end of the recording aircraft are shown, in seconds. */
  horizonS: number;
  /** Seconds of flight covered by the trail behind each aircraft; 0 for none. */
  tailS: number;
}

/** Every aircraft at one instant, one slot per aircraft. Buffers are reused between evaluations. */
export interface FleetState {
  time: number;
  /** HIDDEN, RECORDED or PROJECTED. */
  source: Uint8Array;
  /** Earth-fixed positions in metres, three per slot. */
  position: Float64Array;
  /** Earth-fixed trail ends in metres, three per slot; equal to `position` when there is no trail. */
  tail: Float64Array;
  altitudeM: Float32Array;
  headingDeg: Float32Array;
  pitchDeg: Float32Array;
  bankDeg: Float32Array;
  /** 1 while the aircraft is on the ground. */
  onGround: Uint8Array;
  /** 1 for observed positions, less out of range between two reports, falling at a fixed rate as a projection ages. A drawing aid, not a measured error. */
  certainty: Float32Array;
}

/** One aircraft at one instant, with what the panels need to describe it. */
export interface FlightSample {
  source: number;
  longitude: number;
  latitude: number;
  altitudeM: number;
  /** Down at this instant, whatever the aircraft was doing when last observed. */
  onGround: boolean;
  headingDeg: number;
  speedMs: number;
  /** False in the air when no speed was reported and the positions give none that flies. */
  speedKnown: boolean;
  verticalMs: number;
  bankDeg: number;
  /** Seconds since the last observation; 0 for recorded positions. */
  projectedS: number;
}

const G = 9.80665;
/** A gap this long between samples is flown as a plain great circle: a curve would be invented. */
const MAX_CURVED_GAP_S = 180;
const JOINED = 0;
const CROSSING = 1;
const UNKNOWN = 2;
/** How firmly an aircraft is drawn while it is out of range between two reports. */
const OUT_OF_RANGE_CERTAINTY = 0.55;
/**
 * How soon a turn is taken to end after the last report. Most turns are over within seconds, so carrying one on for
 * longer than this put aircraft further off on the traces of 22 December 2026: docs/evaluation.md.
 */
const TURN_DECAY_S = 10;
/** After four time constants a decaying turn has under 2% of its rate left. */
const TURN_SETTLED_S = TURN_DECAY_S * 4;
const CLIMB_DECAY_S = 240;
const CEILING_M = 13_100;
/** Aircraft this low that are not climbing are about to land, so their course holds only until they are down. */
const APPROACH_FLOOR_M = 450;
/** At airliner speed, level flight this low is a pause in an approach. */
const AIRLINER_APPROACH_FLOOR_M = 950;
/** 110 kt. */
const AIRLINER_MS = 56.6;
/** The standard approach slope, for an aircraft about to land whose own rate of descent is not known. */
const APPROACH_SLOPE = Math.tan(3 * DEG);
/** Height change below which two reports count as level: two 25 ft steps. */
const LEVEL_M = 16;
/** Over at least this long, a change below LEVEL_M is under 1 m/s, so it shows level flight and not a short gap. */
const LEVEL_GAP_S = 16;
const MIN_FLYING_MS = 30;
/** Faster reports are errors, usually from an aircraft whose satellite navigation is being jammed. */
const MAX_SPEED_MS = 350;
const MAX_BANK_DEG = 30;

const NO_PROJECTION = 0;
const FLY_ON = 1;
const STAY_PARKED = 2;
const LAND = 3;
/** Working result of one evaluation. A single instance is reused to avoid garbage per aircraft. */
interface Cursor {
  source: number;
  n: Vec3;
  altitudeM: number;
  onGround: boolean;
  heading: number;
  speed: number;
  vertical: number;
  bank: number;
  projectedS: number;
  outOfRange: boolean;
}

/** Reused by `within`, which runs up to twice per aircraft per frame. */
const scratch: Record<'p' | 'v', Vec3> = { p: [0, 0, 0], v: [0, 0, 0] };

/**
 * Motion model for every loaded aircraft.
 *
 * Between observations each aircraft follows a cubic Hermite curve through its recorded points.
 * Speed and heading run between the reported values instead of following the curve, whose slope
 * carries the rounding of every timestamp. Bank runs between values worked out at each observation:
 * from the curve's lateral acceleration, and from the reported turn at the first and last. After
 * that, aircraft that were still airborne are dead-reckoned along a great circle: their turn rate
 * and climb rate decay, climbs stop at a service ceiling, and descents end near the ground. An
 * aircraft low enough to be on its approach carries on along its course, down if it was descending
 * or its climb rate is unknown, and is shown no longer than any other silent aircraft.
 */
export class Fleet {
  readonly flights: Flight[];
  readonly count: number;
  /** First and last observation over the whole fleet, in Unix seconds. Null without observations. */
  readonly bounds: [number, number] | null;

  private readonly slots = new Map<string, number>();
  private readonly start: Uint32Array;
  private readonly time: Float64Array;
  private readonly normal: Float64Array;
  private readonly altitude: Float32Array;
  /** JOINED, CROSSING or UNKNOWN: what happened between each observation and the next. */
  private readonly gap: Uint8Array;
  private readonly tangent: Float64Array;
  /** Ground speed at each observation, in m/s: as reported, or measured from the curve without a report. */
  private readonly speed: Float32Array;
  /** Heading at each observation, likewise. It counts on past 360, so that neighbours interpolate the short way. */
  private readonly heading: Float32Array;
  /** Bank at each observation. The curve's acceleration jumps there, so this is its mean from either side. */
  private readonly bank: Float32Array;
  private readonly lastTurnRate: Float32Array;
  private readonly lastVertical: Float32Array;
  /** NO_PROJECTION, FLY_ON, STAY_PARKED or LAND. */
  private readonly projection: Uint8Array;
  /** 1 for aircraft whose speed is missing, as `speedKnown` describes. */
  private readonly speedless: Uint8Array;
  /** Where each projection stops turning, and its direction of travel there. */
  private readonly settledNormal: Float64Array;
  private readonly settledDirection: Float64Array;
  /** Off while evaluating trail ends, which need a position only. */
  private wantHeading = true;
  /** Last segment used per slot, so playing forward never searches. */
  private readonly hint: Uint32Array;
  private readonly state: FleetState;
  private readonly cursor: Cursor = {
    source: HIDDEN, n: [0, 0, 1], altitudeM: 0, onGround: false, heading: 0, speed: 0, vertical: 0, bank: 0, projectedS: 0,
    outOfRange: false,
  };

  constructor(flights: Flight[]) {
    this.flights = flights;
    this.count = flights.length;
    this.start = new Uint32Array(this.count + 1);
    const tracks = flights.map(observations);
    let total = 0;
    tracks.forEach((track, slot) => {
      this.slots.set(flights[slot].icao24, slot);
      this.start[slot] = total;
      total += track.length;
    });
    this.start[this.count] = total;

    this.time = new Float64Array(total);
    this.normal = new Float64Array(total * 3);
    this.altitude = new Float32Array(total);
    this.gap = new Uint8Array(total);
    this.tangent = new Float64Array(total * 3);
    this.speed = new Float32Array(total);
    this.heading = new Float32Array(total);
    this.bank = new Float32Array(total);
    this.lastTurnRate = new Float32Array(this.count);
    this.lastVertical = new Float32Array(this.count);
    this.projection = new Uint8Array(this.count);
    this.speedless = new Uint8Array(this.count);
    this.settledNormal = new Float64Array(this.count * 3);
    this.settledDirection = new Float64Array(this.count * 3);
    this.hint = new Uint32Array(this.count);

    let min = Infinity;
    let max = -Infinity;
    tracks.forEach((track, slot) => {
      let at = this.start[slot];
      for (const [i, point] of track.entries()) {
        const gap = i + 1 < track.length ? between(point, track[i + 1]) : 'followed';
        this.gap[at] = gap === 'unknown' ? UNKNOWN : gap === 'crossing' ? CROSSING : JOINED;
        this.time[at] = point.timestamp;
        this.normal.set(toNormal(point.longitude, point.latitude), at * 3);
        this.altitude[at] = point.altitude;
        const { speed = NaN, heading = NaN } = point;
        // Zeros in the air stand for a velocity that never came.
        const missing = speed === 0 && point.altitude > 0;
        this.speed[at] = missing || speed > MAX_SPEED_MS ? NaN : speed;
        this.heading[at] = (missing && heading === 0) || speed > MAX_SPEED_MS ? NaN : heading;
        at++;
      }
      if (track.length) {
        min = Math.min(min, track[0].timestamp);
        max = Math.max(max, track[track.length - 1].timestamp);
      }
    });
    this.bounds = Number.isFinite(min) ? [min, max] : null;
    for (let slot = 0; slot < this.count; slot++) this.prepare(slot, max);

    this.state = {
      time: NaN,
      source: new Uint8Array(this.count),
      position: new Float64Array(this.count * 3),
      tail: new Float64Array(this.count * 3),
      altitudeM: new Float32Array(this.count),
      headingDeg: new Float32Array(this.count),
      pitchDeg: new Float32Array(this.count),
      bankDeg: new Float32Array(this.count),
      onGround: new Uint8Array(this.count),
      certainty: new Float32Array(this.count),
    };
  }

  slotOf(icao24: string): number {
    return this.slots.get(icao24) ?? -1;
  }

  /** How long, in seconds, a projection past the recording has anything to show: approaches end soon, other flights do not. */
  get projectableS(): number {
    if (this.projection.includes(FLY_ON)) return Infinity;
    return this.projection.includes(LAND) ? SILENCE_LIMIT_S : 0;
  }

  /** Evaluates the whole fleet at a time in Unix seconds. The result is overwritten by the next call. */
  evaluate(time: number, options: EvaluateOptions): FleetState {
    const { state, cursor } = this;
    state.time = time;
    for (let slot = 0; slot < this.count; slot++) {
      this.locate(slot, time, options);
      state.source[slot] = cursor.source;
      if (cursor.source === HIDDEN) continue;
      const at = slot * 3;
      writeEcef(state.position, at, cursor.n[0], cursor.n[1], cursor.n[2], cursor.altitudeM);
      state.altitudeM[slot] = cursor.altitudeM;
      state.headingDeg[slot] = cursor.heading;
      state.bankDeg[slot] = cursor.bank;
      state.onGround[slot] = cursor.onGround ? 1 : 0;
      state.pitchDeg[slot] = Math.atan2(cursor.vertical, Math.max(cursor.speed, 40)) / DEG;
      // A fixed schedule, down to 0.45 at the horizon. It is not the measured error, which docs/evaluation.md gives.
      state.certainty[slot] = cursor.projectedS > 0 ? 1 - 0.55 * Math.min(1, cursor.projectedS / options.horizonS)
        : cursor.outOfRange ? OUT_OF_RANGE_CERTAINTY : 1;

      const tailTime = options.tailS > 0 ? this.tailFrom(slot, time, options.tailS) : time;
      if (tailTime < time) {
        this.wantHeading = false;
        this.locate(slot, tailTime, options);
        this.wantHeading = true;
        writeEcef(state.tail, at, cursor.n[0], cursor.n[1], cursor.n[2], cursor.altitudeM);
      } else {
        state.tail[at] = state.position[at];
        state.tail[at + 1] = state.position[at + 1];
        state.tail[at + 2] = state.position[at + 2];
      }
    }
    return state;
  }

  /** Where in time a trail begins: at most `tailS` back, and never before a silence that says nothing of the way flown. */
  private tailFrom(slot: number, time: number, tailS: number): number {
    const last = this.start[slot + 1] - 1;
    const from = Math.max(this.time[this.start[slot]], time - tailS);
    if (from >= time) return time;
    // `locate` has just found the segment, unless the time is past them all.
    let i = time > this.time[last] ? last : this.hint[slot];
    if (this.gap[i] === UNKNOWN && this.time[i + 1] - time < time - this.time[i]) return time;
    for (; this.time[i] > from; i--) if (this.gap[i - 1] === UNKNOWN) return this.time[i];
    return from;
  }

  /** One aircraft at a time in Unix seconds, or null when it is unknown or not shown then. */
  sample(icao24: string, time: number, options: Pick<EvaluateOptions, 'project' | 'horizonS'>): FlightSample | null {
    const slot = this.slotOf(icao24);
    if (slot < 0) return null;
    this.locate(slot, time, options);
    const { cursor } = this;
    if (cursor.source === HIDDEN) return null;
    const [longitude, latitude] = fromNormal(...cursor.n);
    return {
      source: cursor.source,
      longitude,
      latitude,
      altitudeM: cursor.altitudeM,
      onGround: cursor.onGround,
      headingDeg: cursor.heading,
      speedMs: cursor.speed,
      speedKnown: cursor.onGround || this.speedless[slot] === 0,
      verticalMs: cursor.vertical,
      bankDeg: cursor.bank,
      projectedS: cursor.projectedS,
    };
  }

  /** Derives curve tangents and the end-of-track rates that a projection starts from. */
  private prepare(slot: number, fleetEnd: number): void {
    const first = this.start[slot];
    const end = this.start[slot + 1];
    this.hint[slot] = first;
    if (end === first) return;
    const { time, normal, tangent, altitude, speed, heading } = this;

    for (let i = first; i < end; i++) {
      const before = Math.max(first, i - 1);
      const after = Math.min(end - 1, i + 1);
      const dtBefore = time[i] - time[before];
      const dtAfter = time[after] - time[i];
      for (let axis = 0; axis < 3; axis++) {
        const here = normal[i * 3 + axis];
        const slopeBefore = dtBefore > 0 ? (here - normal[before * 3 + axis]) / dtBefore : 0;
        const slopeAfter = dtAfter > 0 ? (normal[after * 3 + axis] - here) / dtAfter : 0;
        // The nearer neighbour gets more weight, which keeps the curve tight on uneven spacing.
        tangent[i * 3 + axis] = dtBefore > 0 && dtAfter > 0
          ? (slopeBefore * dtAfter + slopeAfter * dtBefore) / (dtBefore + dtAfter)
          : slopeBefore + slopeAfter;
      }
    }

    if (end - first > 2) {
      // With no acceleration at either end, the curve does not swing back on its way to the last point.
      for (let axis = 0; axis < 3; axis++) {
        for (const [edge, inner] of [[first, first + 1], [end - 1, end - 2]]) {
          tangent[edge * 3 + axis] = 1.5 * tangent[edge * 3 + axis] - 0.5 * tangent[inner * 3 + axis];
        }
      }
    }

    const flight = this.flights[slot];
    const last = end - 1;
    const previous = Math.max(first, last - 1);
    const dt = time[last] - time[previous];
    if (dt > 0 && dt <= MAX_CURVED_GAP_S) {
      const climbed = altitude[last] - altitude[previous];
      // One 25 ft quantum over a short gap is noise, not a climb.
      this.lastVertical[slot] = Math.abs(climbed) < LEVEL_M ? 0 : Math.max(-25, Math.min(25, climbed / dt));
    }
    // Only headings that were reported, not those filled in below, are steady enough to show a turn.
    const firstTurnRate = last > first ? this.turnRate(first) : 0;
    this.lastTurnRate[slot] = last > first ? this.turnRate(previous) : 0;

    // Gaps in the reports take the report before them, or failing that what the curve measures.
    let knownSpeed = NaN;
    let knownHeading = NaN;
    for (let i = first; i < end; i++) {
      const at = i * 3;
      const direction: Vec3 = [tangent[at], tangent[at + 1], tangent[at + 2]];
      const measured = Math.hypot(...direction) * EARTH_RADIUS_M;
      if (Number.isNaN(speed[i])) speed[i] = Math.min(MAX_SPEED_MS, knownSpeed || measured);
      else knownSpeed = speed[i];
      const before = i > first ? heading[i - 1] : 0;
      if (!Number.isNaN(heading[i])) knownHeading = heading[i];
      else if (Number.isNaN(knownHeading) && measured > 1) {
        heading[i] = headingOf([normal[at], normal[at + 1], normal[at + 2]], direction);
      } else heading[i] = i > first ? before : flight.trueTrack ?? 0;
      heading[i] = before + headingDelta(before, heading[i]);
      if (i > first && i < end - 1) this.bank[i] = this.curveBank(i);
    }
    if (Number.isNaN(knownSpeed) && speed.subarray(first, end).every((value) => value < MIN_FLYING_MS)) this.speedless[slot] = 1;

    if (altitude[first] > 0 && speed[first] > MIN_FLYING_MS) this.bank[first] = bankOf(speed[first], firstTurnRate);
    if (flight.onGround || speed[last] <= MIN_FLYING_MS) this.lastTurnRate[slot] = 0;
    this.bank[last] = bankOf(speed[last], this.lastTurnRate[slot]);
    if (fleetEnd - time[last] > SILENCE_LIMIT_S) return;
    if (flight.onGround) this.projection[slot] = STAY_PARKED;
    if (flight.onGround || speed[last] <= MIN_FLYING_MS) return;
    const vertical = this.lastVertical[slot];
    const floor = vertical === 0 && speed[last] >= AIRLINER_MS ? AIRLINER_APPROACH_FLOOR_M : APPROACH_FLOOR_M;
    const landing = vertical <= 0 && altitude[last] < floor;
    // Already rolling out: nothing says how soon it stops.
    if (landing && altitude[last] <= 0) return;
    this.projection[slot] = landing ? LAND : FLY_ON;

    const { cursor } = this;
    this.hold(slot, last);
    if (this.lastTurnRate[slot] !== 0) this.turnFrom(slot, cursor.n, TURN_SETTLED_S);
    this.settledNormal.set(cursor.n, slot * 3);
    // A quarter turn of the globe further on is the direction of travel, as a unit vector.
    this.settledDirection.set(advance(cursor.n, cursor.heading, (Math.PI / 2) * EARTH_RADIUS_M).normal, slot * 3);
  }

  /**
   * Vertical speed on an approach whose last two reports show no clear change: measured from a report far enough
   * back to tell, 0 if that shows it level, or the standard slope if there is no such report.
   */
  private approachRate(slot: number, last: number): number {
    for (let i = last - 1; i >= this.start[slot]; i--) {
      const dt = this.time[last] - this.time[i];
      if (dt > MAX_CURVED_GAP_S) break;
      if (dt < LEVEL_GAP_S) continue;
      const climbed = this.altitude[last] - this.altitude[i];
      return climbed > -LEVEL_M ? 0 : Math.max(-25, climbed / dt);
    }
    return -this.speed[last] * APPROACH_SLOPE;
  }

  /** Rate of turn from observation `i` to the next, in degrees per second; 0 where it is not known. */
  private turnRate(i: number): number {
    const dt = this.time[i + 1] - this.time[i];
    if (!(dt > 0 && dt <= MAX_CURVED_GAP_S)) return 0;
    const rate = headingDelta(this.heading[i], this.heading[i + 1]) / dt;
    return Math.abs(rate) >= 0.08 ? Math.max(-3, Math.min(3, rate)) : 0;
  }

  /** Bank at an inner observation, from the mean acceleration of the curve on either side of it. */
  private curveBank(i: number): number {
    const { time, normal, tangent } = this;
    const before = time[i] - time[i - 1];
    const after = time[i + 1] - time[i];
    if (before > MAX_CURVED_GAP_S || after > MAX_CURVED_GAP_S) return 0;
    const at = i * 3;
    const [x, y, z] = [normal[at], normal[at + 1], normal[at + 2]];
    const v: Vec3 = [tangent[at], tangent[at + 1], tangent[at + 2]];
    const speedMs = Math.hypot(...v) * EARTH_RADIUS_M;
    if (speedMs <= MIN_FLYING_MS) return 0;
    const a = v.map((slope, axis) => {
      const k = at + axis;
      const slowing = (6 * (normal[k - 3] - normal[k]) / before + 2 * tangent[k - 3] + 4 * slope) / before;
      const gathering = (6 * (normal[k + 3] - normal[k]) / after - 4 * slope - 2 * tangent[k + 3]) / after;
      return (slowing + gathering) / 2;
    });
    // Coordinated turn: tan(bank) = lateral acceleration / g. n x v points left of travel.
    const left = ((y * v[2] - z * v[1]) * a[0] + (z * v[0] - x * v[2]) * a[1] + (x * v[1] - y * v[0]) * a[2])
      * (EARTH_RADIUS_M / speedMs);
    return clampBank(Math.atan((-left * EARTH_RADIUS_M) / G) / DEG);
  }

  private locate(slot: number, time: number, options: Pick<EvaluateOptions, 'project' | 'horizonS'>): void {
    const { cursor } = this;
    const first = this.start[slot];
    const last = this.start[slot + 1] - 1;
    cursor.projectedS = 0;
    cursor.outOfRange = false;
    cursor.bank = 0;
    // The reported flag describes the last observation; earlier ones speak through their altitude.
    cursor.onGround = this.flights[slot].onGround;
    if (last < first || time < this.time[first] - SILENCE_LIMIT_S) {
      cursor.source = HIDDEN;
      return;
    }
    if (time > this.time[last]) {
      this.beyond(slot, last, time, options);
      return;
    }
    cursor.source = RECORDED;
    if (time <= this.time[first] || first === last) {
      this.hold(slot, first);
      if (first !== last) {
        this.within(slot, first, this.time[first]);
        cursor.onGround = cursor.altitudeM <= 0;
      }
      return;
    }

    let i = this.hint[slot];
    if (time < this.time[i] || i >= last) i = first;
    if (time > this.time[Math.min(last, i + 8)]) {
      let low = i;
      let high = last;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (this.time[middle] <= time) low = middle;
        else high = middle;
      }
      i = low;
    }
    while (i < last - 1 && this.time[i + 1] < time) i++;
    this.hint[slot] = i;
    const gap = this.gap[i];
    if (gap === UNKNOWN) {
      this.away(slot, i, time);
      return;
    }
    cursor.outOfRange = gap === CROSSING && Math.min(time - this.time[i], this.time[i + 1] - time) > SILENCE_LIMIT_S;
    this.within(slot, i, time);
    if (time < this.time[last]) cursor.onGround = cursor.altitudeM <= 0;
  }

  /** Holds the aircraft at whichever of two reports is near in time, and hides it in between. */
  private away(slot: number, i: number, time: number): void {
    const { cursor } = this;
    const since = time - this.time[i];
    const until = this.time[i + 1] - time;
    const near = since <= until ? i : i + 1;
    this.hold(slot, near);
    cursor.vertical = 0;
    cursor.onGround = this.altitude[near] <= 0;
    if (Math.min(since, until) > SILENCE_LIMIT_S) cursor.source = HIDDEN;
  }

  private hold(slot: number, index: number, rates = true): void {
    const { cursor } = this;
    const at = index * 3;
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = this.normal[at + axis];
    if (!rates) return;
    cursor.altitudeM = this.altitude[index];
    cursor.heading = normalizeDegrees(this.heading[index]);
    cursor.speed = this.speed[index];
    cursor.vertical = this.lastVertical[slot];
    cursor.bank = this.bank[index];
  }

  /** Cubic Hermite interpolation inside segment `i`, on the sphere. */
  private within(slot: number, i: number, time: number): void {
    const { cursor, normal, tangent, altitude } = this;
    const dt = this.time[i + 1] - this.time[i];
    const u = dt > 0 ? Math.max(0, Math.min(1, (time - this.time[i]) / dt)) : 1;
    const curved = dt <= MAX_CURVED_GAP_S;
    const u2 = u * u;
    const u3 = u2 * u;
    const { p } = scratch;
    if (curved) {
      for (let axis = 0; axis < 3; axis++) {
        const p0 = normal[i * 3 + axis];
        const p1 = normal[i * 3 + 3 + axis];
        const m0 = tangent[i * 3 + axis] * dt;
        const m1 = tangent[i * 3 + 3 + axis] * dt;
        p[axis] = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * p1 + (u3 - u2) * m1;
      }
    } else {
      const dot = Math.min(1, normal[i * 3] * normal[i * 3 + 3] + normal[i * 3 + 1] * normal[i * 3 + 4] + normal[i * 3 + 2] * normal[i * 3 + 5]);
      const omega = Math.acos(dot);
      const so = Math.sin(omega) || 1;
      const k0 = omega < 1e-9 ? 1 - u : Math.sin((1 - u) * omega) / so;
      const k1 = omega < 1e-9 ? u : Math.sin(u * omega) / so;
      for (let axis = 0; axis < 3; axis++) p[axis] = k0 * normal[i * 3 + axis] + k1 * normal[i * 3 + 3 + axis];
    }
    const length = Math.hypot(p[0], p[1], p[2]) || 1;
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = p[axis] / length;
    cursor.altitudeM = altitude[i] + (altitude[i + 1] - altitude[i]) * u;
    if (!this.wantHeading) return;
    cursor.vertical = dt > 0 ? (altitude[i + 1] - altitude[i]) / dt : 0;
    cursor.heading = normalizeDegrees(this.heading[i] + (this.heading[i + 1] - this.heading[i]) * u);
    // Between two sightings on the ground this far apart, an aircraft was parked and not taxiing throughout.
    const parked = !curved && u > 0 && u < 1 && altitude[i] <= 0 && altitude[i + 1] <= 0;
    cursor.speed = parked ? 0 : this.speed[i] + (this.speed[i + 1] - this.speed[i]) * u;
    cursor.bank = this.bank[i] + (this.bank[i + 1] - this.bank[i]) * u;
  }

  /** Dead reckoning past the last observation. */
  private beyond(slot: number, last: number, time: number, options: Pick<EvaluateOptions, 'project' | 'horizonS'>): void {
    const { cursor } = this;
    let dt = time - this.time[last];
    const mode = this.projection[slot];
    // A parked aircraft goes nowhere, so its last observation serves as long as anyone's.
    const waiting = mode === STAY_PARKED && dt <= SILENCE_LIMIT_S;
    if (!options.project || mode === NO_PROJECTION || waiting || time - this.bounds![1] > options.horizonS) {
      this.hold(slot, last);
      cursor.source = dt <= SILENCE_LIMIT_S ? RECORDED : HIDDEN;
      return;
    }
    if (mode === LAND && dt > SILENCE_LIMIT_S) {
      cursor.source = HIDDEN;
      return;
    }
    cursor.source = PROJECTED;
    cursor.projectedS = dt;
    if (mode === STAY_PARKED) {
      this.hold(slot, last);
      return;
    }

    let vertical = this.lastVertical[slot];
    const start = this.altitude[last];
    let landed = false;
    if (mode === LAND) {
      vertical ||= this.approachRate(slot, last);
      const downS = vertical < 0 ? -start / vertical : Infinity;
      landed = dt >= downS;
      dt = Math.min(dt, downS);
    }
    cursor.altitudeM = start;
    cursor.vertical = 0;
    if (vertical > 0) {
      const decay = Math.exp(-dt / CLIMB_DECAY_S);
      cursor.altitudeM = Math.max(start, Math.min(CEILING_M, start + vertical * CLIMB_DECAY_S * (1 - decay)));
      cursor.vertical = cursor.altitudeM >= CEILING_M ? 0 : vertical * decay;
    } else if (vertical < 0) {
      cursor.altitudeM = start + vertical * dt;
      cursor.vertical = vertical;
      if (mode === FLY_ON && cursor.altitudeM < Math.min(start, APPROACH_FLOOR_M)) {
        cursor.source = HIDDEN;
        return;
      }
    }
    cursor.speed = this.speed[last];

    const turn = this.lastTurnRate[slot];
    if (turn !== 0 && dt < TURN_SETTLED_S) {
      this.hold(slot, last, false);
      this.turnFrom(slot, cursor.n, dt);
      cursor.bank = bankOf(cursor.speed, turn * Math.exp(-dt / TURN_DECAY_S));
      if (landed) this.touchDown();
      return;
    }
    // The settled course: a great circle through `settledNormal` along `settledDirection`.
    const angle = (cursor.speed * (turn === 0 ? dt : dt - TURN_SETTLED_S)) / EARTH_RADIUS_M;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const { p, v } = scratch;
    for (let axis = 0; axis < 3; axis++) {
      const n = this.settledNormal[slot * 3 + axis];
      const d = this.settledDirection[slot * 3 + axis];
      p[axis] = cursor.n[axis] = n * c + d * s;
      v[axis] = d * c - n * s;
    }
    if (this.wantHeading) cursor.heading = headingOf(p, v);
    if (landed) this.touchDown();
  }

  /** Stops the cursor where a projected approach met the ground. */
  private touchDown(): void {
    const { cursor } = this;
    cursor.onGround = true;
    cursor.altitudeM = 0;
    cursor.speed = 0;
    cursor.vertical = 0;
    cursor.bank = 0;
  }

  /** Flies a decaying turn in short legs from `n`, leaving the result in the cursor. */
  private turnFrom(slot: number, n: Vec3, dt: number): void {
    const { cursor } = this;
    const turn = this.lastTurnRate[slot];
    const last = this.start[slot + 1] - 1;
    const speed = this.speed[last];
    const steps = Math.max(1, Math.ceil(dt / 15));
    const step = dt / steps;
    let normal = n;
    let heading = this.heading[last];
    for (let k = 0; k < steps; k++) {
      const swept = turn * TURN_DECAY_S * (Math.exp((-k * step) / TURN_DECAY_S) - Math.exp((-(k + 1) * step) / TURN_DECAY_S));
      const leg = advance(normal, heading + swept / 2, speed * step);
      normal = leg.normal;
      heading = leg.heading + swept / 2;
    }
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = normal[axis];
    cursor.heading = normalizeDegrees(heading);
  }
}

/** Bank of a coordinated turn, in degrees, at a speed in m/s and a rate of turn in degrees per second. */
function bankOf(speedMs: number, rate: number): number {
  return clampBank(Math.atan((speedMs * rate * DEG) / G) / DEG);
}

function clampBank(degrees: number): number {
  return Math.max(-MAX_BANK_DEG, Math.min(MAX_BANK_DEG, degrees));
}

/** Recorded points with strictly increasing times, or the single reported state when there is no track. */
function observations(flight: Flight): FlightTrackPoint[] {
  const track: FlightTrackPoint[] = [];
  for (const point of flight.track ?? []) {
    if (!track.length || point.timestamp > track[track.length - 1].timestamp) track.push(point);
  }
  const last = track.at(-1);
  if (last) {
    // Positions that came without a velocity can still end in a state that has one.
    if (last.speed === undefined) track[track.length - 1] = { ...last, ...velocityOf(flight) };
    return track;
  }
  if (!Number.isFinite(flight.longitude) || !Number.isFinite(flight.latitude)) return [];
  return [{
    longitude: flight.longitude,
    latitude: flight.latitude,
    altitude: flight.baroAltitude ?? 0,
    timestamp: Number.isFinite(flight.lastContact) ? flight.lastContact : 0,
    ...velocityOf(flight),
  }];
}

function velocityOf(flight: Flight): Pick<FlightTrackPoint, 'speed' | 'heading'> {
  return { speed: flight.velocity ?? undefined, heading: flight.trueTrack ?? undefined };
}
