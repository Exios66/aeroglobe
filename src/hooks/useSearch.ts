import { useQuery } from '@tanstack/react-query';
import Fuse from 'fuse.js';
import { useMemo } from 'react';
import { searchFlights, shouldPollApi } from '../services/api';
import { compileQuery, flightLabel, operatorName, type Reference } from '../search/match';
import {
  airportTraffic, flightsNear, searchAirports, searchRoutes, toAirportHit, type AirportHit, type RouteHit,
} from '../search/places';
import { airportCode, searchFlightIndex, toSearchResult } from '../search/routeQuery';
import type { FlightRecord } from '../services/staticData';
import { useCatalogStore, useFlightStore } from '../store';
import type { Flight, FlightSearchResult } from '../types/flight';
import { SEARCH_DEBOUNCE_MS } from '../utils/constants';
import { useDebouncedValue } from './useDebouncedValue';
import { useTraffic } from './useTraffic';

const MAX_FLIGHTS = 7;
const MAX_AT_AIRPORT = 6;
const NEAR_AIRPORT_KM = 50;

export interface FlightGroup {
  title: string;
  results: FlightSearchResult[];
}

function describeFlight(flight: Flight, { airlines }: Reference): FlightSearchResult {
  const { detail } = flight;
  return {
    icao24: flight.icao24,
    callsign: flight.callsign,
    airline: operatorName(flight, airlines) ?? '',
    flightNumber: flightLabel(flight),
    route: detail?.originIata && detail.destinationIata ? `${detail.originIata} → ${detail.destinationIata}` : '',
    status: detail?.status ?? (flight.onGround ? 'landed' : 'active'),
  };
}

/** The best few loaded aircraft for a query, and the addresses of all that match. */
function searchLoaded(query: string, flights: Map<string, Flight>, reference: Reference): { best: Flight[]; matching: string[] } {
  const matches = compileQuery(query, reference);
  const ranks: Flight[][] = [];
  const matching: string[] = [];
  if (matches) {
    for (const flight of flights.values()) {
      const rank = matches(flight);
      if (rank < 0) continue;
      matching.push(flight.icao24);
      const group = (ranks[rank] ??= []);
      if (group.length < MAX_FLIGHTS) group.push(flight);
    }
  }
  return { best: ranks.flat().slice(0, MAX_FLIGHTS), matching };
}

/**
 * Searches the loaded aircraft, the day's flight index, and the airport and airline references;
 * with an API configured, flights come from the API instead. `airport` asks for the traffic at one
 * airport rather than a text match.
 */
export function useSearch(query: string, airport: string | null = null) {
  const text = useDebouncedValue(query, SEARCH_DEBOUNCE_MS).trim();
  const useApi = shouldPollApi(import.meta.env);
  const flights = useFlightStore((state) => state.flights);
  const records = useCatalogStore((state) => state.records);
  const airports = useCatalogStore((state) => state.airports);
  const airlines = useCatalogStore((state) => state.airlines);
  const hasQuery = text.length > 1;

  const api = useQuery({
    queryKey: ['search', text],
    queryFn: () => searchFlights(text),
    enabled: useApi && hasQuery && !airport,
    staleTime: 10_000,
  });

  const loaded = useMemo(() => searchLoaded(text, flights, { airlines, airports }), [text, flights, airlines, airports]);

  const traffic = useTraffic();
  const total = useMemo(
    () => loaded.matching.reduce((count, icao24) => count + Number(traffic.find(icao24) !== null), 0),
    [loaded, traffic],
  );

  const results = useMemo<FlightSearchResult[]>(() => {
    if (useApi) return api.data?.results ?? [];
    const found = loaded.best.map((flight) => describeFlight(flight, { airlines, airports }));
    const shown = new Set(loaded.best.map((flight) => flight.detail?.recordId ?? flight.icao24));
    const elsewhere = hasQuery
      ? searchFlightIndex(text, records, airports, airlines)
        .filter((result) => !shown.has(result.recordId ?? '') && !shown.has(result.icao24))
      : [];
    return [...found, ...elsewhere].slice(0, MAX_FLIGHTS);
  }, [useApi, api.data, loaded, text, hasQuery, records, airports, airlines]);

  const airportHits = useMemo<AirportHit[]>(
    () => (hasQuery && !airport ? searchAirports(text, airports) : []),
    [text, hasQuery, airport, airports],
  );
  const routes = useMemo<RouteHit[]>(
    () => (hasQuery && !airport ? searchRoutes(text, airportHits[0]?.icao ?? null, records, airports) : []),
    [text, hasQuery, airport, airportHits, records, airports],
  );

  const airportGroups = useMemo<FlightGroup[]>(() => {
    const row = airport ? airports.get(airport) : undefined;
    if (!airport || !row) return [];
    const code = airportCode(airport, airports);
    const list = (rows: FlightRecord[]) =>
      rows.slice(0, MAX_AT_AIRPORT).map((record) => toSearchResult(record, airports, airlines));
    const { departures, arrivals } = airportTraffic(airport, records);
    const groups = [
      { title: `Departures from ${code}`, results: list(departures) },
      { title: `Arrivals at ${code}`, results: list(arrivals) },
    ].filter((group) => group.results.length > 0);
    if (groups.length) return groups;
    const { longitude, latitude } = toAirportHit(row);
    const near = flightsNear([longitude, latitude], flights.values(), NEAR_AIRPORT_KM, MAX_AT_AIRPORT);
    return near.length
      ? [{ title: `Last observed near ${code}`, results: near.map((flight) => describeFlight(flight, { airlines, airports })) }]
      : [];
  }, [airport, airports, airlines, records, flights]);

  const nothing = hasQuery && !airport && !results.length && !airportHits.length && !routes.length;
  const names = useMemo(() => (nothing && text.length > 3
    ? new Fuse(
      [...new Set([...Array.from(airlines.values(), (row) => row[2]), ...Array.from(airports.values(), (row) => row[3])])],
      { threshold: 0.3 },
    )
    : null), [nothing, text, airlines, airports]);
  const suggestion = names?.search(text, { limit: 1 })[0]?.item ?? null;

  return {
    /** Flights that match the text, best first. */
    results,
    routes,
    airports: airportHits,
    /** Traffic at the chosen airport. */
    airportGroups,
    /** Aircraft on the globe that "Show only matches" would keep. */
    total: hasQuery ? total : 0,
    /** A near spelling, when nothing matched. */
    suggestion,
    source: useApi ? api.data?.source ?? null : 'snapshot',
    isSearching: query.trim() !== text || (useApi && api.isFetching),
    hasQuery,
    /** The text these results answer. */
    text,
  };
}
