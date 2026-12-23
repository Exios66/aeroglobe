import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { distanceM } from '../../src/sim/geodesy';
import { mulberry32 } from '../random';
import type { ReadsbTrace } from '../readsb';
import { buildAirports } from '../ref';
import { simulateLeg, type Airport, type SimPoint } from '../simulation/flight';
import { FLEET, HUBS, type AircraftType, type FleetClass } from '../simulation/world';
import type { TraceSource } from './types';

/** The day the bundled sample shows. The simulator can produce any date. */
export const SIMULATED_DATE = '2026-10-12';

const DAY_S = 86_400;
/** Airframes start this long before the day, so that it opens with aircraft already on their way. */
const WARM_UP_S = 30 * 3600;
/** ICAO has allocated no state this block, so no real aircraft carries these addresses. */
const ADDRESS_BLOCK = 0xfa0000;
/** Leaves room for every leg an airframe can fly in a day, which keeps call signs unique. */
const CALLSIGNS_PER_AIRFRAME = 16;

/** A leg, timed in Unix seconds from leaving the gate. */
export interface SimulatedLeg {
  icao24: string;
  callsign: string;
  type: AircraftType;
  from: Airport;
  to: Airport;
  start: number;
  points: SimPoint[];
}

const REF = fileURLToPath(new URL('../inputs/', import.meta.url));

/** The hubs, with positions from the committed reference data. */
async function loadHubs(): Promise<Airport[]> {
  const [ourAirports, openFlights] = await Promise.all([
    readFile(`${REF}ourairports-filtered.csv`, 'utf8'),
    readFile(`${REF}openflights-airports.dat`, 'utf8'),
  ]);
  const rows = new Map(buildAirports(ourAirports, openFlights).map((row) => [row[0], row]));
  return Object.keys(HUBS).map((icao) => {
    const row = rows.get(icao);
    if (!row) throw new Error(`airport ${icao} missing from pipeline/inputs`);
    return { icao, country: row[4], lat: row[5], lon: row[6], elevFt: row[7] };
  });
}

function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash;
}

function pick<T>(items: readonly T[], weight: (item: T) => number, random: () => number): T {
  const weights = items.map(weight);
  let mark = random() * weights.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < items.length; i++) {
    mark -= weights[i];
    if (mark < 0) return items[i];
  }
  return items[items.length - 1];
}

const distanceKm = (a: Airport, b: Airport) => distanceM([a.lon, a.lat], [b.lon, b.lat]) / 1000;

/** How attractive a destination is: busier airports, near the usual distance for the class, and home routes for short flights. */
function pull(from: Airport, to: Airport, group: FleetClass, type: AircraftType): number {
  if (from === to || HUBS[to.icao] < group.minHub) return 0;
  const km = distanceKm(from, to);
  if (km < type.minKm || km > type.maxKm) return 0;
  const spread = Math.log(km / group.typicalKm) / group.spread;
  const domestic = from.country === to.country && km < 5000 ? 1.8 : 1;
  return HUBS[to.icao] * domestic * Math.exp(-spread * spread / 2);
}

/** Moves a departure into the class's working day at the airport, by the Sun: an early bank, then a tail through the morning. */
function nextDeparture(ready: number, airport: Airport, group: FleetClass, random: () => number): number {
  const [open, close] = group.hours;
  const local = (((ready / 3600 + airport.lon / 15) % 24) + 24) % 24;
  if ((local >= open && local <= close) || local + 24 <= close) return ready;
  const wait = local < open ? open - local : open + 24 - local;
  return ready + (wait + 3.2 * random() ** 1.7) * 3600;
}

/** Every leg of one airframe that is in progress at some point of the day, in order. */
function flyAirframe(index: number, group: FleetClass, hubs: Airport[], date: string): SimulatedLeg[] {
  const random = mulberry32(seedOf(`${date}/${index}`));
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000;
  const type = pick(group.types, () => 1, random);
  const base = pick(hubs, (hub) => {
    const served = hubs.some((other) => pull(hub, other, group, type) > 0);
    return HUBS[hub.icao] >= group.minHub && served ? HUBS[hub.icao] : 0;
  }, random);

  const legs: SimulatedLeg[] = [];
  let at = base;
  let ready = dayStart - WARM_UP_S + random() * DAY_S * 0.4;
  for (;;) {
    const here = at;
    const start = Math.round(nextDeparture(ready, here, group, random));
    if (start >= dayStart + DAY_S) return legs;
    const home = here !== base && pull(here, base, group, type) > 0 && random() < 0.55;
    const to = home ? base : pick(hubs, (hub) => pull(here, hub, group, type), random);
    const points = simulateLeg(here, to, type, random);
    const end = start + points[points.length - 1].t;
    if (end > dayStart) {
      legs.push({
        icao24: (ADDRESS_BLOCK + index).toString(16),
        callsign: `SIM${(index + 1) * CALLSIGNS_PER_AIRFRAME + legs.length}`,
        type, from: here, to, start, points,
      });
    }
    const [shortest, longest] = group.turnaround;
    ready = end + (shortest + (longest - shortest) * random()) * 60;
    at = to;
  }
}

/** Every simulated leg in progress on a date, airframe by airframe. The same date always gives the same day. */
export async function* simulateDay(date: string): AsyncGenerator<SimulatedLeg[]> {
  const hubs = await loadHubs();
  let index = 0;
  for (const group of FLEET) {
    for (let i = 0; i < group.airframes; i++, index++) {
      const legs = flyAirframe(index, group, hubs, date);
      if (legs.length > 0) yield legs;
    }
  }
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

function toTrace(legs: SimulatedLeg[]): ReadsbTrace {
  const { icao24, type, start: timestamp } = legs[0];
  return {
    icao: icao24,
    r: `SIM-${String(parseInt(icao24, 16) - ADDRESS_BLOCK + 1).padStart(3, '0')}`,
    t: type.code,
    timestamp,
    trace: legs.flatMap((leg) => leg.points.map((point, i) => [
      round(leg.start - timestamp + point.t, 1),
      round(point.lat, 5),
      round(point.lon, 5),
      point.altFt === null ? 'ground' : Math.round(point.altFt / 25) * 25,
      round(point.gsKt, 1),
      round(point.trk, 1),
      0,
      null,
      i === 0 ? { flight: leg.callsign, category: type.category } : null,
    ])),
  };
}

/**
 * A whole day of made-up traffic between real airports. Flights already under way at midnight, and
 * those still flying at the end, are traced from gate to gate, so both of their airports are known.
 */
export const simulatedSource: TraceSource = {
  name: 'simulated',
  attribution: 'Simulated by AeroGlobe; not real flights',
  async *traces(date: string): AsyncGenerator<ReadsbTrace> {
    for await (const legs of simulateDay(date)) yield toTrace(legs);
  },
};
