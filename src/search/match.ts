import type { AirlineRow, AirportRow } from '../services/staticData';
import type { Flight } from '../types/flight';
import { parseRouteQuery, resolveAirportCode } from './routeQuery';

/** Reference tables a query is read against. */
export interface Reference {
  airlines: Map<string, AirlineRow>;
  airports: Map<string, AirportRow>;
}

/** An airline callsign: three letters, then a number. Registrations such as N9ML do not fit. */
const AIRLINE_CALLSIGN = /^([A-Z]{3})\d/;

/** The ICAO airline code a callsign starts with, or null for private and unreadable callsigns. */
export function operatorCode(callsign: string | null | undefined): string | null {
  const code = AIRLINE_CALLSIGN.exec(callsign?.trim() ?? '')?.[1] ?? null;
  // The simulated sample day numbers its flights SIM1, SIM2 and so on.
  return code === 'SIM' ? null : code;
}

/** The operator's name, or null when the reference data does not have it. */
export function operatorName(flight: Flight, airlines: Map<string, AirlineRow>): string | null {
  const code = operatorCode(flight.callsign);
  return flight.detail?.airline || (code ? airlines.get(code)?.[2] : undefined) || null;
}

/** The callsign, else the flight number, else the transponder address, which every aircraft has. */
export function flightLabel(flight: Flight): string {
  return flight.callsign?.trim() || flight.detail?.flightNumber || flight.icao24.toUpperCase();
}

/** True when a word of `text` starts with `needle`. Both are lower case. */
export function startsAWord(text: string, needle: string): boolean {
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
  }
  return false;
}

/**
 * Compiles a query once so it can be tested against every aircraft. The result is a rank, best
 * first (0 is an exact callsign), or -1 for no match. It reads callsigns, passenger flight
 * numbers ("UA123" finds UAL123), addresses, registrations, types, operators, cities, airport
 * codes and routes.
 */
export function compileQuery(query: string, { airlines, airports }: Reference): ((flight: Flight) => number) | null {
  const text = query.trim();
  if (text.length < 2) return null;

  const route = parseRouteQuery(text);
  const dep = route && resolveAirportCode(route.dep, airports);
  const arr = route && resolveAirportCode(route.arr, airports);
  if (dep && arr) {
    return ({ detail }) => (detail?.originIcao === dep && detail.destinationIcao === arr ? 0 : -1);
  }

  const lower = text.toLowerCase();
  const compact = text.toUpperCase().replace(/\s+/g, '');
  const operators = new Set<string>();
  const callsigns = new Set([compact]);
  const passengerNumber = /^([A-Z][A-Z0-9]|[0-9][A-Z])(\d{1,4})$/.exec(compact);
  for (const [icao, iata, name] of airlines.values()) {
    if (icao === compact || iata === compact || (lower.length > 2 && startsAWord(name.toLowerCase(), lower))) operators.add(icao);
    if (passengerNumber && iata === passengerNumber[1]) callsigns.add(icao + passengerNumber[2]);
  }
  const airport = resolveAirportCode(compact, airports);
  const numeric = /^\d{2,}$/.test(compact);

  return (flight) => {
    const callsign = flight.callsign?.trim() ?? '';
    if (callsigns.has(callsign) || flight.icao24.toUpperCase() === compact) return 0;
    const { detail } = flight;
    if (detail && (detail.flightNumber.toUpperCase() === compact || detail.registration.toUpperCase() === compact)) return 0;
    for (const candidate of callsigns) if (callsign.startsWith(candidate)) return 1;
    if (operators.has(operatorCode(callsign) ?? '')) return 2;
    if (numeric && callsign.includes(compact)) return 3;
    if (compact.length > 3 && flight.icao24.toUpperCase().startsWith(compact)) return 3;
    if (!detail) return -1;
    if (airport && (detail.originIcao === airport || detail.destinationIcao === airport)) return 2;
    if (detail.registration.toUpperCase().startsWith(compact) || detail.aircraftType.toUpperCase().startsWith(compact)) return 2;
    if (lower.length > 2 && [detail.airline, detail.originCity, detail.destinationCity].some((value) => startsAWord(value.toLowerCase(), lower))) return 2;
    return -1;
  };
}
