import type { Flight, FlightTrackPoint } from '../types/flight';
import { advance, DEG, EARTH_RADIUS_M, fromNormal, headingDelta, headingOf, toNormal, writeEcef, type Vec3 } from './geodesy';

/** Why an aircraft is where it is drawn. Only `RECORDED` positions were observed. */
export const HIDDEN = 0;
export const RECORDED = 1;
export const PROJECTED = 2;

export interface EvaluateOptions {
  /** Carry aircraft past their last observation by dead reckoning. */
  project: boolean;
  /** Longest projection, in seconds. */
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
  /** 1 for observed positions, falling as a projection ages and its uncertainty grows. */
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
  verticalMs: number;
  bankDeg: number;
  /** Seconds since the last observation; 0 for recorded positions. */
  projectedS: number;
}

const G = 9.80665;
/** A gap this long between samples is flown as a plain great circle: a curve would be invented. */
const MAX_CURVED_GAP_S = 180;
/** Aircraft hold their first or last observation this long, which covers snapshot scatter. */
const HOLD_S = 90;
/** Only aircraft still being observed when the recording stopped are projected onward. */
const STILL_OBSERVED_S = 180;
const TURN_DECAY_S = 45;
/** After four time constants a decaying turn has under 2% of its rate left. */
const TURN_SETTLED_S = TURN_DECAY_S * 4;
const CLIMB_DECAY_S = 240;
const CEILING_M = 13_100;
const APPROACH_FLOOR_M = 450;
const MIN_FLYING_MS = 30;
const MAX_BANK_DEG = 30;

const NO_PROJECTION = 0;
const FLY_ON = 1;
const STAY_PARKED = 2;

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
}

/** Reused by `within`, which runs up to twice per aircraft per frame. */
const scratch: Record<'p' | 'v' | 'a', Vec3> = { p: [0, 0, 0], v: [0, 0, 0], a: [0, 0, 0] };

/**
 * Motion model for every loaded aircraft.
 *
 * Between observations each aircraft follows a cubic Hermite curve through its recorded points, so
 * position and velocity are both continuous and headings turn instead of snapping. Bank comes from
 * the lateral acceleration of that curve. After the last observation, aircraft that were still
 * airborne are dead-reckoned along a great circle: their turn rate and climb rate decay, climbs
 * stop at a service ceiling, and descents end near the ground.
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
  private readonly tangent: Float64Array;
  private readonly lastSpeed: Float32Array;
  private readonly lastHeading: Float32Array;
  private readonly lastTurnRate: Float32Array;
  private readonly lastVertical: Float32Array;
  /** NO_PROJECTION, FLY_ON or STAY_PARKED. */
  private readonly projection: Uint8Array;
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
    this.tangent = new Float64Array(total * 3);
    this.lastSpeed = new Float32Array(this.count);
    this.lastHeading = new Float32Array(this.count);
    this.lastTurnRate = new Float32Array(this.count);
    this.lastVertical = new Float32Array(this.count);
    this.projection = new Uint8Array(this.count);
    this.settledNormal = new Float64Array(this.count * 3);
    this.settledDirection = new Float64Array(this.count * 3);
    this.hint = new Uint32Array(this.count);

    let min = Infinity;
    let max = -Infinity;
    tracks.forEach((track, slot) => {
      let at = this.start[slot];
      for (const point of track) {
        this.time[at] = point.timestamp;
        this.normal.set(toNormal(point.longitude, point.latitude), at * 3);
        this.altitude[at] = point.altitude;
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

  /** True when at least one aircraft was still airborne and observed as the recording ended. */
  get canProject(): boolean {
    return this.projection.includes(FLY_ON);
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
      state.certainty[slot] = cursor.projectedS > 0 ? 1 - 0.55 * Math.min(1, cursor.projectedS / options.horizonS) : 1;

      const tailTime = options.tailS > 0 ? Math.max(this.time[this.start[slot]], time - options.tailS) : time;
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
    const { time, normal, tangent, altitude } = this;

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

    const flight = this.flights[slot];
    const last = end - 1;
    const previous = Math.max(first, last - 1);
    const dt = time[last] - time[previous];
    const at = last * 3;
    const n: Vec3 = [normal[at], normal[at + 1], normal[at + 2]];
    const direction: Vec3 = [tangent[at], tangent[at + 1], tangent[at + 2]];
    const measured = Math.hypot(...direction) * EARTH_RADIUS_M;
    const track = flight.track;
    const reportedHeading = track?.[track.length - 1]?.heading ?? flight.trueTrack;
    const reportedSpeed = track?.[track.length - 1]?.speed ?? flight.velocity;
    this.lastSpeed[slot] = Math.min(350, reportedSpeed ?? measured);
    this.lastHeading[slot] = reportedHeading ?? (measured > 1 ? headingOf(n, direction) : 0);

    if (dt > 0 && dt <= MAX_CURVED_GAP_S) {
      const vertical = (altitude[last] - altitude[previous]) / dt;
      // One 25 ft quantum over a short gap is noise, not a climb.
      this.lastVertical[slot] = Math.abs(altitude[last] - altitude[previous]) < 16
        ? 0
        : Math.max(-25, Math.min(25, vertical));
      const headingBefore = track?.[track.length - 2]?.heading;
      if (headingBefore != null && reportedHeading != null) {
        const rate = headingDelta(headingBefore, reportedHeading) / dt;
        this.lastTurnRate[slot] = Math.abs(rate) < 0.08 ? 0 : Math.max(-3, Math.min(3, rate));
      }
    }
    if (fleetEnd - time[last] > STILL_OBSERVED_S) return;
    if (flight.onGround) this.projection[slot] = STAY_PARKED;
    if (flight.onGround || this.lastSpeed[slot] <= MIN_FLYING_MS) return;
    this.projection[slot] = FLY_ON;

    const { cursor } = this;
    this.hold(slot, last);
    if (this.lastTurnRate[slot] !== 0) this.turnFrom(slot, cursor.n, TURN_SETTLED_S);
    this.settledNormal.set(cursor.n, slot * 3);
    // A quarter turn of the globe further on is the direction of travel, as a unit vector.
    this.settledDirection.set(advance(cursor.n, cursor.heading, (Math.PI / 2) * EARTH_RADIUS_M).normal, slot * 3);
  }

  private locate(slot: number, time: number, options: Pick<EvaluateOptions, 'project' | 'horizonS'>): void {
    const { cursor } = this;
    const first = this.start[slot];
    const last = this.start[slot + 1] - 1;
    cursor.projectedS = 0;
    cursor.bank = 0;
    // The reported flag describes the last observation; earlier ones speak through their altitude.
    cursor.onGround = this.flights[slot].onGround;
    if (last < first || time < this.time[first] - HOLD_S) {
      cursor.source = HIDDEN;
      return;
    }
    if (time > this.time[last]) {
      this.beyond(slot, last, time - this.time[last], options);
      return;
    }
    cursor.source = RECORDED;
    if (time <= this.time[first] || first === last) {
      this.hold(slot, first);
      if (first !== last) {
        this.within(first, this.time[first]);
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
    this.within(i, time);
    if (time < this.time[last]) cursor.onGround = cursor.altitudeM <= 0;
  }

  private hold(slot: number, index: number, rates = true): void {
    const { cursor } = this;
    const at = index * 3;
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = this.normal[at + axis];
    if (!rates) return;
    cursor.altitudeM = this.altitude[index];
    cursor.heading = this.lastHeading[slot];
    cursor.speed = this.lastSpeed[slot];
    cursor.vertical = this.lastVertical[slot];
  }

  /** Cubic Hermite interpolation inside segment `i`, on the sphere. */
  private within(i: number, time: number): void {
    const { cursor, normal, tangent } = this;
    const dt = this.time[i + 1] - this.time[i];
    const u = dt > 0 ? Math.max(0, Math.min(1, (time - this.time[i]) / dt)) : 1;
    const curved = dt <= MAX_CURVED_GAP_S;
    const u2 = u * u;
    const u3 = u2 * u;
    const { p, v, a } = scratch;
    a[0] = a[1] = a[2] = 0;
    if (curved) {
      for (let axis = 0; axis < 3; axis++) {
        const p0 = normal[i * 3 + axis];
        const p1 = normal[i * 3 + 3 + axis];
        const m0 = tangent[i * 3 + axis] * dt;
        const m1 = tangent[i * 3 + 3 + axis] * dt;
        p[axis] = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * p1 + (u3 - u2) * m1;
        v[axis] = ((6 * u2 - 6 * u) * (p0 - p1) + (3 * u2 - 4 * u + 1) * m0 + (3 * u2 - 2 * u) * m1) / (dt || 1);
        a[axis] = ((12 * u - 6) * (p0 - p1) + (6 * u - 4) * m0 + (6 * u - 2) * m1) / (dt * dt || 1);
      }
    } else {
      const dot = Math.min(1, normal[i * 3] * normal[i * 3 + 3] + normal[i * 3 + 1] * normal[i * 3 + 4] + normal[i * 3 + 2] * normal[i * 3 + 5]);
      const omega = Math.acos(dot);
      const so = Math.sin(omega) || 1;
      const k0 = omega < 1e-9 ? 1 - u : Math.sin((1 - u) * omega) / so;
      const k1 = omega < 1e-9 ? u : Math.sin(u * omega) / so;
      const d0 = omega < 1e-9 ? -1 : (-omega * Math.cos((1 - u) * omega)) / so;
      const d1 = omega < 1e-9 ? 1 : (omega * Math.cos(u * omega)) / so;
      for (let axis = 0; axis < 3; axis++) {
        p[axis] = k0 * normal[i * 3 + axis] + k1 * normal[i * 3 + 3 + axis];
        v[axis] = (d0 * normal[i * 3 + axis] + d1 * normal[i * 3 + 3 + axis]) / dt;
      }
    }
    const length = Math.hypot(p[0], p[1], p[2]) || 1;
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = p[axis] / length;
    const speed = Math.hypot(v[0], v[1], v[2]) * EARTH_RADIUS_M;
    cursor.speed = speed;
    cursor.altitudeM = this.altitude[i] + (this.altitude[i + 1] - this.altitude[i]) * u;
    cursor.vertical = dt > 0 ? (this.altitude[i + 1] - this.altitude[i]) / dt : 0;
    if (!this.wantHeading) return;
    if (speed > 1) cursor.heading = headingOf(cursor.n, v);
    if (curved && speed > MIN_FLYING_MS) {
      // Coordinated turn: tan(bank) = lateral acceleration / g. n x v points left of travel.
      const [x, y, z] = cursor.n;
      const left = ((y * v[2] - z * v[1]) * a[0] + (z * v[0] - x * v[2]) * a[1] + (x * v[1] - y * v[0]) * a[2])
        / (Math.hypot(v[0], v[1], v[2]) || 1);
      const bank = Math.atan((-left * EARTH_RADIUS_M) / G) / DEG;
      cursor.bank = clampBank(bank);
    }
  }

  /** Dead reckoning, `dt` seconds past the last observation. */
  private beyond(slot: number, last: number, dt: number, options: Pick<EvaluateOptions, 'project' | 'horizonS'>): void {
    const { cursor } = this;
    const mode = this.projection[slot];
    if (!options.project || mode === NO_PROJECTION || dt > options.horizonS) {
      this.hold(slot, last);
      cursor.source = dt <= HOLD_S ? RECORDED : HIDDEN;
      return;
    }
    cursor.source = PROJECTED;
    cursor.projectedS = dt;
    if (mode === STAY_PARKED) {
      this.hold(slot, last);
      return;
    }

    const vertical = this.lastVertical[slot];
    const start = this.altitude[last];
    cursor.altitudeM = start;
    cursor.vertical = 0;
    if (vertical > 0) {
      const decay = Math.exp(-dt / CLIMB_DECAY_S);
      cursor.altitudeM = Math.max(start, Math.min(CEILING_M, start + vertical * CLIMB_DECAY_S * (1 - decay)));
      cursor.vertical = cursor.altitudeM >= CEILING_M ? 0 : vertical * decay;
    } else if (vertical < 0) {
      cursor.altitudeM = start + vertical * dt;
      cursor.vertical = vertical;
      if (cursor.altitudeM < Math.min(start, APPROACH_FLOOR_M)) {
        cursor.source = HIDDEN;
        return;
      }
    }
    cursor.speed = this.lastSpeed[slot];

    const turn = this.lastTurnRate[slot];
    if (turn !== 0 && dt < TURN_SETTLED_S) {
      this.hold(slot, last, false);
      this.turnFrom(slot, cursor.n, dt);
      const rate = turn * Math.exp(-dt / TURN_DECAY_S) * DEG;
      cursor.bank = clampBank(Math.atan((cursor.speed * rate) / G) / DEG);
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
  }

  /** Flies a decaying turn in short legs from `n`, leaving the result in the cursor. */
  private turnFrom(slot: number, n: Vec3, dt: number): void {
    const { cursor } = this;
    const turn = this.lastTurnRate[slot];
    const speed = this.lastSpeed[slot];
    const steps = Math.max(1, Math.ceil(dt / 15));
    const step = dt / steps;
    let normal = n;
    let heading = this.lastHeading[slot];
    for (let k = 0; k < steps; k++) {
      const swept = turn * TURN_DECAY_S * (Math.exp((-k * step) / TURN_DECAY_S) - Math.exp((-(k + 1) * step) / TURN_DECAY_S));
      const leg = advance(normal, heading + swept / 2, speed * step);
      normal = leg.normal;
      heading = leg.heading + swept / 2;
    }
    for (let axis = 0; axis < 3; axis++) cursor.n[axis] = normal[axis];
    cursor.heading = (heading + 360) % 360;
  }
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
  if (track.length) return track;
  if (!Number.isFinite(flight.longitude) || !Number.isFinite(flight.latitude)) return [];
  return [{
    longitude: flight.longitude,
    latitude: flight.latitude,
    altitude: flight.baroAltitude ?? 0,
    timestamp: Number.isFinite(flight.lastContact) ? flight.lastContact : 0,
  }];
}
