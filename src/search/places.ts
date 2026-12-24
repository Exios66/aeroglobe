import { recordedRoute, type AirlineRow, type AirportRow, type FlightRecord } from '../services/staticData';
import type { Flight } from '../types/flight';
import { haversineDistance } from '../utils/geo';
import { flightLabel, operatorCode, startsAWord, type Reference } from './match';
import { airportCode, parseRouteQuery, resolveAirportCode } from './routeQuery';

/** An airport that matches a query, with what the day's index knows about it. */
export interface AirportHit {
  icao: string;
  code: string;
  name: string;
  city: string;
  country: string;
  longitude: number;
  latitude: number;
}

/** A pair of airports with at least one flight between them in the day's index. */
export interface RouteHit {
  dep: string;
  arr: string;
  label: string;
  cities: string;
  flights: number;
}

export function toAirportHit(row: AirportRow): AirportHit {
  return { icao: row[0], code: row[1] ?? row[0], name: row[2], city: row[3], country: row[4], longitude: row[6], latitude: row[5] };
}

/** Airports by exact code, then by city, then by a word of their name. */
export function searchAirports(query: string, airports: Map<string, AirportRow>, limit = 4): AirportHit[] {
  const wanted = query.trim().toLowerCase();
  if (wanted.length < 2) return [];
  const ranked: [rank: number, row: AirportRow][] = [];
  for (const row of airports.values()) {
    const [icao, iata, name, city] = row;
    let rank = -1;
    if (iata?.toLowerCase() === wanted || icao.toLowerCase() === wanted) rank = 0;
    else if (wanted.length < 3) continue;
    else if (city.toLowerCase().startsWith(wanted)) rank = 2;
    else if (startsAWord(name.toLowerCase(), wanted) || startsAWord(city.toLowerCase(), wanted)) rank = 4;
    if (rank < 0) continue;
    // Where a city has several airports, the international ones with a passenger code come first.
    ranked.push([rank - (iata ? 0.5 : 0) - (/international|heathrow/i.test(name) ? 0.25 : 0), row]);
  }
  return ranked.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, row]) => toAirportHit(row));
}

/** The two airports of a query such as "ORD-DEN", when both codes are known. */
export function airportPair(query: string, airports: Map<string, AirportRow>): { from: AirportHit; to: AirportHit } | null {
  const pair = parseRouteQuery(query);
  const from = pair && airports.get(resolveAirportCode(pair.dep, airports) ?? '');
  const to = pair && airports.get(resolveAirportCode(pair.arr, airports) ?? '');
  return from && to ? { from: toAirportHit(from), to: toAirportHit(to) } : null;
}

/** Routes flown in the index: the pair that was asked for, or those that touch `airport`. */
export function searchRoutes(
  query: string,
  airport: string | null,
  records: FlightRecord[],
  airports: Map<string, AirportRow>,
  limit = 4,
): RouteHit[] {
  const pair = parseRouteQuery(query);
  const from = pair && resolveAirportCode(pair.dep, airports);
  const to = pair && resolveAirportCode(pair.arr, airports);
  if (!airport && !(from && to)) return [];
  const found = new Map<string, RouteHit>();
  for (const record of records) {
    const { dep, arr } = recordedRoute(record);
    if (!dep || !arr) continue;
    if (from && to ? dep !== from || arr !== to : dep !== airport && arr !== airport) continue;
    const key = `${dep}-${arr}`;
    const hit = found.get(key);
    if (hit) hit.flights++;
    else {
      found.set(key, {
        dep,
        arr,
        label: `${airportCode(dep, airports)} → ${airportCode(arr, airports)}`,
        cities: [airports.get(dep)?.[3], airports.get(arr)?.[3]].filter(Boolean).join(' to '),
        flights: 1,
      });
    }
  }
  return [...found.values()].sort((a, b) => b.flights - a.flights).slice(0, limit);
}

/** Flights in the index that left from, or arrived at, an airport. */
export function airportTraffic(icao: string, records: FlightRecord[]): { departures: FlightRecord[]; arrivals: FlightRecord[] } {
  const departures: FlightRecord[] = [];
  const arrivals: FlightRecord[] = [];
  for (const record of records) {
    const { dep, arr } = recordedRoute(record);
    if (dep === icao) departures.push(record);
    if (arr === icao) arrivals.push(record);
  }
  return {
    departures: departures.sort((a, b) => a.dep.t - b.dep.t),
    arrivals: arrivals.sort((a, b) => a.arr.t - b.arr.t),
  };
}

/** Loaded aircraft whose last observation was within `km` of a place, nearest first. */
export function flightsNear(place: [number, number], flights: Iterable<Flight>, km: number, limit: number): Flight[] {
  const near: [distance: number, flight: Flight][] = [];
  for (const flight of flights) {
    if (Math.abs(flight.latitude - place[1]) > km / 110) continue;
    const distance = haversineDistance(place, [flight.longitude, flight.latitude]);
    if (distance <= km) near.push([distance, flight]);
  }
  return near.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, flight]) => flight);
}

/** Airliners stay below this: it keeps faulty altitude reports out of the examples. */
const CRUISE_CEILING_M = 12_600;

/** Queries that find something in the traffic on screen, for the empty search box. */
export function exampleQueries(
  flights: Map<string, Flight>,
  records: FlightRecord[],
  { airlines, airports }: Reference,
): { query: string; finds: string }[] {
  const examples: { query: string; finds: string }[] = [];
  const operators = new Map<string, number>();
  const places = new Map<string, number>();
  let cruising: Flight | null = null;
  for (const flight of flights.values()) {
    const code = operatorCode(flight.callsign);
    if (code && airlines.has(code)) {
      operators.set(code, (operators.get(code) ?? 0) + 1);
      const altitude = flight.baroAltitude ?? 0;
      if (altitude > (cruising?.baroAltitude ?? 0) && altitude < CRUISE_CEILING_M) cruising = flight;
    }
    const icao = flight.detail?.nearAirport?.icao ?? flight.detail?.destinationIcao;
    if (icao) places.set(icao, (places.get(icao) ?? 0) + 1);
  }
  const most = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];

  const operator = airlines.get(most(operators) ?? '') as AirlineRow | undefined;
  if (operator) examples.push({ query: operator[2], finds: 'Every flight of one operator' });
  if (cruising) examples.push({ query: flightLabel(cruising), finds: 'One flight, by callsign' });
  const journey = records.find((record) => {
    const { dep, arr } = recordedRoute(record);
    return dep && arr && dep !== arr;
  });
  if (journey?.dep.ap && journey.arr.ap) {
    examples.push({
      query: `${airportCode(journey.dep.ap, airports)}-${airportCode(journey.arr.ap, airports)}`,
      finds: 'Flights between two airports',
    });
  }
  const place = airports.get(most(places) ?? '');
  if (place) examples.push({ query: place[3], finds: 'An airport, by city or code' });
  return examples;
}
