import type { Fleet, FlightSample } from '../sim/fleet';
import { flightPhase, phaseOf, type FlightPhase } from '../sim/phase';
import { PROJECTION_HORIZON_S } from '../sim/timeWindow';
import type { FilterState, RegionCode } from '../types/filters';
import type { Flight, FlightStatus } from '../types/flight';
import { ALTITUDE_MAX_FT } from '../theme/altitude';
import { getRegionForCoordinates, isWithinAltitudeRange, metersToFeet } from '../utils/geo';
import { compileQuery, operatorCode, type Reference } from './match';

export const ALTITUDE_BIN_FT = 1000;
const BINS = ALTITUDE_MAX_FT / ALTITUDE_BIN_FT;

/** Which picture of the traffic to describe: the clock's, on the globe's own motion model. */
export interface TrafficMoment {
  fleet: Fleet | null;
  /** Whether the globe carries aircraft past their last observation. */
  project: boolean;
  /** Unix milliseconds; null describes each aircraft as it was last reported. */
  time: number | null;
}

/** The aircraft on the globe at one moment, with what every filter needs to know about them. */
export interface TrafficIndex {
  /** Unix milliseconds; null while `flights` are last reports. */
  time: number | null;
  /** The data this was made from, with aircraft that are not on the globe at `time`. */
  loaded: ReadonlyMap<string, Flight>;
  flights: Flight[];
  phase: FlightPhase[];
  /** Regions are looked up on demand: they take longer than everything else together. */
  regionOf: (index: number) => RegionCode | null;
}

/** The flight as it is at the sampled moment. */
function placed(flight: Flight, sample: FlightSample): Flight {
  const tracked = Boolean(flight.track?.length);
  return {
    ...flight,
    longitude: sample.longitude,
    latitude: sample.latitude,
    // The motion model reads a missing report as 0; the panels say that it is missing.
    baroAltitude: tracked || flight.baroAltitude !== null ? sample.altitudeM : null,
    velocity: sample.speedKnown && (tracked || flight.velocity !== null) ? sample.speedMs : null,
    trueTrack: sample.headingDeg,
    onGround: sample.onGround,
  };
}

/**
 * Places every aircraft at `moment`, leaving out those that are not on the globe then. It samples
 * the fleet one aircraft at a time because `Fleet.evaluate` would overwrite the frame being drawn.
 */
export function indexTraffic(map: Map<string, Flight>, { fleet, project, time }: TrafficMoment): TrafficIndex {
  const flights: Flight[] = [];
  const phase: FlightPhase[] = [];
  for (const flight of map.values()) {
    if (!fleet || time === null) {
      flights.push(flight);
      phase.push(flightPhase(flight));
      continue;
    }
    const sample = fleet.sample(flight.icao24, time / 1000, { project, horizonS: PROJECTION_HORIZON_S });
    if (!sample) continue;
    flights.push(placed(flight, sample));
    phase.push(phaseOf(sample.onGround, sample.verticalMs));
  }
  const regions: (RegionCode | null | undefined)[] = [];
  return {
    time: fleet ? time : null,
    loaded: map,
    flights,
    phase,
    regionOf: (index) => {
      const known = regions[index];
      if (known !== undefined) return known;
      const { longitude, latitude } = flights[index];
      return (regions[index] = getRegionForCoordinates(longitude, latitude));
    },
  };
}

/** Counts per value. Each group ignores its own filter, so it shows what choosing a value would give. */
export interface TrafficCounts {
  /** One count per 1,000 ft; the last also takes everything above the scale. */
  altitude: Uint32Array;
  regions: Map<RegionCode, number>;
  phases: Map<FlightPhase, number>;
  operators: Map<string, number>;
  types: Map<string, number>;
  statuses: Map<FlightStatus, number>;
}

export const noCounts = (): TrafficCounts => ({
  altitude: new Uint32Array(BINS),
  regions: new Map(),
  phases: new Map(),
  operators: new Map(),
  types: new Map(),
  statuses: new Map(),
});

export interface TrafficView {
  /** Unix milliseconds; null while the view holds last reports. */
  time: number | null;
  /** Aircraft that pass the filters, as they are at `time`. */
  flights: Flight[];
  /** How many aircraft are on the globe at `time`, filtered out or not. */
  total: number;
  /** The data this was made from, with aircraft that are not on the globe at `time`. */
  loaded: ReadonlyMap<string, Flight>;
  /** The filters this view answers. */
  filters: FilterState;
  /** Worked out when first read. */
  readonly counts: TrafficCounts;
  /** One aircraft at `time`, filtered out or not; null when it is not on the globe. */
  find: (icao24: string) => Flight | null;
}

const ALTITUDE = 1;
const REGION = 2;
const PHASE = 4;
const OPERATOR = 8;
const TYPE = 16;
const STATUS = 32;

const has = <K>(chosen: Set<K>, value: K | null | undefined): boolean => value != null && chosen.has(value);

const add = <K>(counts: Map<K, number>, key: K | null | undefined) => {
  if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
};

/** Applies every filter to the traffic in `index`. */
export function viewTraffic(index: TrafficIndex, filters: FilterState, reference: Reference): TrafficView {
  const matches = compileQuery(filters.searchQuery, reference);
  const regions = new Set(filters.regions);
  const phases = new Set(filters.phases);
  const operators = new Set(filters.airlines);
  const types = new Set(filters.aircraftTypes);
  const statuses = new Set(filters.statuses);

  /** The filters aircraft `i` fails, as bits; -1 when it does not match the text. */
  const failures = (i: number): number => {
    const flight = index.flights[i];
    if (matches && matches(flight) < 0) return -1;
    const { detail } = flight;
    let failed = 0;
    if (!isWithinAltitudeRange(metersToFeet(flight.baroAltitude), filters.altitudeRange)) failed |= ALTITUDE;
    if (regions.size && !has(regions, index.regionOf(i))) failed |= REGION;
    if (phases.size && !phases.has(index.phase[i])) failed |= PHASE;
    if (operators.size && !has(operators, operatorCode(flight.callsign))) failed |= OPERATOR;
    if (types.size && !has(types, detail?.aircraftType)) failed |= TYPE;
    if (statuses.size && !has(statuses, detail?.status)) failed |= STATUS;
    return failed;
  };

  /** An aircraft that fails one filter still counts towards that filter's own group. */
  const countAll = (): TrafficCounts => {
    const counts = noCounts();
    index.flights.forEach((flight, i) => {
      const failed = failures(i);
      if (failed < 0) return;
      if ((failed & ~ALTITUDE) === 0) {
        const bin = Math.floor(metersToFeet(flight.baroAltitude) / ALTITUDE_BIN_FT);
        counts.altitude[Math.min(BINS - 1, Math.max(0, bin))]++;
      }
      if ((failed & ~REGION) === 0) add(counts.regions, index.regionOf(i));
      if ((failed & ~PHASE) === 0) add(counts.phases, index.phase[i]);
      if ((failed & ~OPERATOR) === 0) add(counts.operators, operatorCode(flight.callsign));
      if ((failed & ~TYPE) === 0) add(counts.types, flight.detail?.aircraftType);
      if ((failed & ~STATUS) === 0) add(counts.statuses, flight.detail?.status);
    });
    return counts;
  };

  let counts: TrafficCounts | null = null;
  let byAddress: Map<string, Flight> | null = null;
  return {
    time: index.time,
    flights: index.flights.filter((_, i) => failures(i) === 0),
    total: index.flights.length,
    loaded: index.loaded,
    filters,
    get counts() {
      return (counts ??= countAll());
    },
    find: (icao24) => (byAddress ??= new Map(index.flights.map((flight) => [flight.icao24, flight]))).get(icao24) ?? null,
  };
}
