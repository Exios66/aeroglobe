import { flightPhase, type FlightPhase } from '../sim/phase';
import type { FilterState, RegionCode } from '../types/filters';
import type { Flight, FlightStatus } from '../types/flight';
import { ALTITUDE_MAX_FT } from '../theme/altitude';
import { getRegionForCoordinates, isWithinAltitudeRange, metersToFeet } from '../utils/geo';
import { compileQuery, operatorCode, type Reference } from './match';

export const ALTITUDE_BIN_FT = 1000;
const BINS = ALTITUDE_MAX_FT / ALTITUDE_BIN_FT;

/** What every filter needs to know about each loaded aircraft, worked out once per load. */
interface TrafficIndex {
  flights: Flight[];
  altitudeFt: Float32Array;
  region: (RegionCode | null)[];
  phase: FlightPhase[];
  operator: (string | null)[];
}

const indexes = new WeakMap<Map<string, Flight>, TrafficIndex>();

function indexOf(map: Map<string, Flight>): TrafficIndex {
  let index = indexes.get(map);
  if (!index) {
    const flights = Array.from(map.values());
    index = {
      flights,
      altitudeFt: Float32Array.from(flights, (flight) => metersToFeet(flight.baroAltitude)),
      region: flights.map((flight) => getRegionForCoordinates(flight.longitude, flight.latitude)),
      phase: flights.map(flightPhase),
      operator: flights.map((flight) => operatorCode(flight.callsign)),
    };
    indexes.set(map, index);
  }
  return index;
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

export interface TrafficView {
  flights: Flight[];
  counts: TrafficCounts;
}

const ALTITUDE = 1;
const REGION = 2;
const PHASE = 4;
const OPERATOR = 8;
const TYPE = 16;
const STATUS = 32;

const add = <K>(counts: Map<K, number>, key: K) => counts.set(key, (counts.get(key) ?? 0) + 1);

/**
 * Applies every filter in one pass. An aircraft that fails a single filter still counts towards
 * that filter's own group, which is what lets the panel show useful numbers for unchosen values.
 */
export function viewTraffic(map: Map<string, Flight>, filters: FilterState, reference: Reference): TrafficView {
  const index = indexOf(map);
  const matches = compileQuery(filters.searchQuery, reference);
  const regions = new Set(filters.regions);
  const phases = new Set(filters.phases);
  const operators = new Set(filters.airlines);
  const types = new Set(filters.aircraftTypes);
  const statuses = new Set(filters.statuses);
  const counts: TrafficCounts = {
    altitude: new Uint32Array(BINS),
    regions: new Map(),
    phases: new Map(),
    operators: new Map(),
    types: new Map(),
    statuses: new Map(),
  };
  const flights: Flight[] = [];

  for (let i = 0; i < index.flights.length; i++) {
    const flight = index.flights[i];
    if (matches && matches(flight) < 0) continue;
    const altitude = index.altitudeFt[i];
    const region = index.region[i];
    const phase = index.phase[i];
    const operator = index.operator[i];
    const type = flight.detail?.aircraftType || null;
    const status = flight.detail?.status ?? null;

    let failed = 0;
    if (!isWithinAltitudeRange(altitude, filters.altitudeRange)) failed |= ALTITUDE;
    if (regions.size && !(region && regions.has(region))) failed |= REGION;
    if (phases.size && !phases.has(phase)) failed |= PHASE;
    if (operators.size && !(operator && operators.has(operator))) failed |= OPERATOR;
    if (types.size && !(type && types.has(type))) failed |= TYPE;
    if (statuses.size && !(status && statuses.has(status))) failed |= STATUS;

    if (failed === 0) flights.push(flight);
    if ((failed & ~ALTITUDE) === 0) {
      counts.altitude[Math.min(BINS - 1, Math.max(0, Math.floor(altitude / ALTITUDE_BIN_FT)))]++;
    }
    if (region && (failed & ~REGION) === 0) add(counts.regions, region);
    if ((failed & ~PHASE) === 0) add(counts.phases, phase);
    if (operator && (failed & ~OPERATOR) === 0) add(counts.operators, operator);
    if (type && (failed & ~TYPE) === 0) add(counts.types, type);
    if (status && (failed & ~STATUS) === 0) add(counts.statuses, status);
  }
  return { flights, counts };
}
