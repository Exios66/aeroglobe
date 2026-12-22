import { decodeSamples, type ChunkEntry, type HourChunk, type SamplePoint } from '../../shared/trackCodec';
import type { Flight, FlightDetail } from '../types/flight';

export interface CatalogDay {
  date: string;
  source: string;
  attribution: string;
  featured: boolean;
  hours: { h: number; file: string; bytes: number; aircraft: number }[];
  flightsFile: string;
}

export interface Catalog {
  schemaVersion: number;
  generatedAt: string;
  days: CatalogDay[];
  airportsFile: string;
  airlinesFile: string;
  timezonesFile: string;
}

/** Pipeline flight record (spec §5.3). */
export interface FlightRecord {
  id: string;
  icao24: string;
  cs: string | null;
  r: string | null;
  ty: string | null;
  al: string | null;
  dep: { ap: string | null; t: number; conf: string };
  arr: { ap: string | null; t: number; conf: string };
  km: number;
  maxAltFt: number;
  hours: number[];
}

/** Compact airport row from `ref/airports.json`: [icao, iata, name, city, country, lat, lon, elevFt, tz]. */
export type AirportRow = [string, string | null, string, string, string, number, number, number, string | null];

/** Compact airline row from `ref/airlines.json`: [icao, iata, name, callsignPrefix]. */
export type AirlineRow = [string, string | null, string, string | null];

/**
 * Resolves the data directory from `VITE_DATA_BASE_URL`, defaulting to `data/` under the
 * app's base path so both Pages (`/aeroglobe/data/`) and Vercel (`/data/`) work.
 */
export function dataBaseUrl(env: { VITE_DATA_BASE_URL?: string; BASE_URL: string }): string {
  const explicit = env.VITE_DATA_BASE_URL?.trim();
  if (explicit) return explicit.endsWith('/') ? explicit : `${explicit}/`;
  return `${env.BASE_URL}data/`;
}

const MAX_CACHED_FILES = 24;
const fileCache = new Map<string, { expires: number; value: Promise<unknown> }>();

export function clearStaticDataCache(): void {
  fileCache.clear();
}

async function fetchJson<T>(base: string, file: string, revision = ''): Promise<T> {
  const key = `${base}${file}:${revision}`;
  const cached = fileCache.get(key);
  if (cached && cached.expires > Date.now()) {
    fileCache.delete(key);
    fileCache.set(key, cached);
    return cached.value as Promise<T>;
  }
  const value = (async () => {
    const response = await fetch(`${base}${file}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${file} request failed with status ${response.status}`);
    return await response.json() as T;
  })();
  fileCache.set(key, { expires: Date.now() + (file === 'catalog.json' ? 60_000 : 15 * 60_000), value });
  while (fileCache.size > MAX_CACHED_FILES) fileCache.delete(fileCache.keys().next().value!);
  try {
    return await value;
  } catch (error) {
    if (fileCache.get(key)?.value === value) fileCache.delete(key);
    throw error;
  }
}

/** Fetches and validates the catalog. @throws {Error} On a non-OK response or missing days. */
export async function fetchCatalog(base: string): Promise<Catalog> {
  const catalog = await fetchJson<Catalog>(base, 'catalog.json');
  if (!Array.isArray(catalog.days)) throw new Error('catalog.json has no days array');
  return catalog;
}

/** The day with the greatest date; null when the catalog has no days. */
export function latestDay(catalog: Catalog): CatalogDay | null {
  let best: CatalogDay | null = null;
  for (const day of catalog.days) if (!best || day.date > best.date) best = day;
  return best;
}

/** Twenty-four aircraft counts, using zero when the catalog omits an hour. */
export function hourCounts(hours: { h: number; aircraft: number }[]): number[] {
  const counts = Array.from({ length: 24 }, () => 0);
  for (const hour of hours) {
    if (hour.h >= 0 && hour.h < 24) counts[hour.h] = hour.aircraft;
  }
  return counts;
}

/** The hour with the most aircraft; null when none has any. */
export function busiestHour(day: CatalogDay): CatalogDay['hours'][number] | null {
  return day.hours.reduce<CatalogDay['hours'][number] | null>(
    (best, hour) => (hour.aircraft > (best?.aircraft ?? 0) ? hour : best),
    null,
  );
}

/**
 * The requested populated hour when there is one. Otherwise the latest, which is the news of a
 * recorded day; a simulated day has no news, so it opens on its busiest sky.
 */
export function selectHour(
  day: CatalogDay,
  requested: number | null | undefined,
): CatalogDay['hours'][number] | null {
  if (requested != null) {
    const match = day.hours.find((hour) => hour.h === requested && hour.aircraft > 0);
    if (match) return match;
  }
  return (day.source === 'simulated' ? busiestHour(day) : null) ?? latestHour(day);
}

/** Returns the hour entry with the greatest index among those with aircraft, or overall if none have; null for no hours. */
export function latestHour(day: CatalogDay): CatalogDay['hours'][number] | null {
  let best: CatalogDay['hours'][number] | null = null;
  let bestAny: CatalogDay['hours'][number] | null = null;
  for (const hour of day.hours) {
    if (!bestAny || hour.h > bestAny.h) bestAny = hour;
    if (hour.aircraft > 0 && (!best || hour.h > best.h)) best = hour;
  }
  return best ?? bestAny;
}

/** An aircraft of one hour, with the index record of the leg it ended that hour on. */
type ChunkFlight = Flight & { recordId: string | null };

/**
 * Decodes one hour chunk into one state per airframe, placed at its last sample. A chunk holds
 * separate entries for each leg and for time on the ground; they are joined here into one track,
 * and the last entry in the air gives the callsign and leg. Ground rows keep a null
 * baroAltitude. Samples without a finite position are skipped.
 */
export async function fetchChunkStates(base: string, file: string, revision = ''): Promise<ChunkFlight[]> {
  const chunk = await fetchJson<HourChunk>(base, file, revision);
  const airframes = new Map<string, { entry: ChunkEntry; points: SamplePoint[] }[]>();
  for (const entry of chunk.a ?? []) {
    const points = decodeSamples(entry.p, chunk.t0).filter(({ lat, lon }) => Number.isFinite(lat) && Number.isFinite(lon));
    if (points.length === 0) continue;
    const parts = airframes.get(entry.id);
    if (parts) parts.push({ entry, points });
    else airframes.set(entry.id, [{ entry, points }]);
  }

  const states: ChunkFlight[] = [];
  for (const parts of airframes.values()) {
    parts.sort((a, b) => a.points[0].t - b.points[0].t);
    const { entry } = parts.filter((part) => part.entry.f !== null).at(-1) ?? parts[parts.length - 1];
    const points = parts.flatMap((part) => part.points)
      .sort((a, b) => a.t - b.t)
      .filter((point, index, all) => index === 0 || point.t > all[index - 1].t);
    const p = points[points.length - 1];
    states.push({
      icao24: entry.id,
      recordId: entry.f,
      callsign: entry.cs,
      originCountry: '',
      longitude: p.lon,
      latitude: p.lat,
      baroAltitude: p.altFt === null ? null : p.altFt / 3.28084,
      velocity: p.gsKt * 0.514444,
      trueTrack: p.trk,
      onGround: p.altFt === null,
      lastContact: p.t,
      track: points.map((point) => ({
        longitude: point.lon,
        latitude: point.lat,
        altitude: point.altFt === null ? 0 : point.altFt / 3.28084,
        timestamp: point.t,
        speed: point.gsKt * 0.514444,
        heading: point.trk,
      })),
    });
  }
  return states;
}

/** Fetches the per-day flights index. */
export async function fetchFlightsIndex(base: string, file: string, revision = ''): Promise<FlightRecord[]> {
  const body = await fetchJson<{ v: number; flights: FlightRecord[] }>(base, file, revision);
  return Array.isArray(body.flights) ? body.flights : [];
}

/** Reference rows only add names, so a missing or damaged file must not keep the aircraft away. */
async function fetchRows<T>(base: string, file: string, revision: string): Promise<T[]> {
  const rows = await fetchJson<T[]>(base, file, revision).catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

/** Shorter than any scheduled hop: two airports this close are one aircraft passing both. */
const MIN_JOURNEY_KM = 30;

/**
 * The airports a record really connects. The index names the nearest airport to each end of a
 * recording, so an aircraft seen for thirty seconds on approach appears to fly from its
 * destination to its destination. Those come back as `near` and never as a route.
 */
export function recordedRoute(record: FlightRecord): { dep: string | null; arr: string | null; near: string | null } {
  const { dep, arr } = record;
  if (record.km >= MIN_JOURNEY_KM) return { dep: dep.ap, arr: arr.ap, near: null };
  return { dep: null, arr: null, near: (dep.conf === 'ground' ? dep.ap : null) ?? arr.ap ?? dep.ap };
}

/** Builds the detail for one indexed flight, resolving airports and the airline from the reference rows. */
export function buildFlightDetail(
  record: FlightRecord,
  airports: Map<string, AirportRow>,
  airlines: Map<string, AirlineRow>,
): FlightDetail {
  const route = recordedRoute(record);
  const dep = route.dep ? airports.get(route.dep) : undefined;
  const arr = route.arr ? airports.get(route.arr) : undefined;
  const near = route.near ? airports.get(route.near) : undefined;
  const airline = record.al ? airlines.get(record.al) : undefined;
  return {
    flightNumber: record.cs?.trim() || record.icao24.toUpperCase(),
    airline: airline?.[2] ?? '',
    airlineIata: airline?.[1] ?? '',
    originIata: dep?.[1] ?? route.dep ?? '',
    originCity: dep?.[3] ?? '',
    originIcao: route.dep ?? undefined,
    originCoordinates: dep ? [dep[6], dep[5]] : undefined,
    originTz: dep?.[8] ?? undefined,
    destinationIata: arr?.[1] ?? route.arr ?? '',
    destinationCity: arr?.[3] ?? '',
    destinationIcao: route.arr ?? undefined,
    destinationCoordinates: arr ? [arr[6], arr[5]] : undefined,
    destinationTz: arr?.[8] ?? undefined,
    nearAirport: near ? { icao: near[0], iata: near[1], name: near[2], city: near[3] } : undefined,
    departureTime: new Date(record.dep.t * 1000).toISOString(),
    arrivalTime: new Date(record.arr.t * 1000).toISOString(),
    status: 'active',
    aircraftType: record.ty ?? '',
    registration: record.r ?? '',
    recordId: record.id,
    routeCoordinates: dep && arr ? [
      [dep[6], dep[5]],
      [arr[6], arr[5]],
    ] : [],
  };
}

/**
 * Loads one day's aircraft with real details attached: the requested populated hour, or the newest
 * one, plus the day's flights index and the airport and airline references. Flights without an
 * index entry keep their recorded data and have no detail.
 *
 * A failing hour chunk does not fail the whole load: the nearest populated hour is tried, and the
 * failed hours come back in `unavailableHours` so the timeline can mark them as unavailable
 * (spec §7 — never fabricate positions for a missing hour).
 */
export async function loadLatestStates(
  base: string,
  requestedDay?: string | null,
  requestedHour?: number | null,
): Promise<{
  states: Flight[];
  day: CatalogDay;
  hour: CatalogDay['hours'][number];
  flights: number;
  records: FlightRecord[];
  airports: Map<string, AirportRow>;
  airlines: Map<string, AirlineRow>;
  unavailableHours: number[];
  days: CatalogDay[];
}> {
  const catalog = await fetchCatalog(base);
  const day = requestedDay ? catalog.days.find((candidate) => candidate.date === requestedDay) ?? null : latestDay(catalog);
  const selected = day ? selectHour(day, requestedHour) : null;
  if (!day || !selected) throw new Error('the data catalog has no hours to load');

  // Try the selected hour first, then every other populated hour, nearest first.
  const byDistance = (a: { h: number }, b: { h: number }) => (
    Math.abs(a.h - selected.h) - Math.abs(b.h - selected.h) || b.h - a.h
  );
  const populated = day.hours.filter((candidate) => candidate.aircraft > 0);
  const candidates = [
    selected,
    ...populated.filter((candidate) => candidate.h !== selected.h).sort(byDistance),
    latestHour(day) !== null ? day.hours.filter((h) => !populated.includes(h)).sort(byDistance) : [],
  ].flat();

  const [records, airportRows, airlineRows] = await Promise.all([
    fetchFlightsIndex(base, day.flightsFile, catalog.generatedAt).catch(() => [] as FlightRecord[]),
    fetchRows<AirportRow>(base, catalog.airportsFile, catalog.generatedAt),
    fetchRows<AirlineRow>(base, catalog.airlinesFile, catalog.generatedAt),
  ]);

  const unavailableHours: number[] = [];
  let states: ChunkFlight[] | null = null;
  let hour: CatalogDay['hours'][number] | null = null;
  for (const candidate of candidates) {
    if (unavailableHours.includes(candidate.h)) continue;
    try {
      states = await fetchChunkStates(base, candidate.file, catalog.generatedAt);
      hour = candidate;
      break;
    } catch {
      unavailableHours.push(candidate.h);
    }
  }
  if (!states || !hour) {
    throw new Error('no hour chunks could be loaded from the data directory');
  }

  const airports = new Map(airportRows.map((row) => [row[0], row]));
  const airlines = new Map(airlineRows.map((row) => [row[0], row]));
  const byId = new Map(records.map((record) => [record.id, record]));
  const byAirframe = new Map<string, FlightRecord[]>();
  for (const record of [...records].sort((a, b) => a.dep.t - b.dep.t)) {
    const legs = byAirframe.get(record.icao24);
    if (legs) legs.push(record);
    else byAirframe.set(record.icao24, [record]);
  }

  const enriched: Flight[] = states.map(({ recordId, ...state }) => {
    // One that stood all hour has the leg that brought it there, or the first of its day.
    const legs = byAirframe.get(state.icao24) ?? [];
    const record = (recordId ? byId.get(recordId) : undefined)
      ?? legs.filter(({ dep }) => dep.t <= state.lastContact).at(-1)
      ?? legs[0];
    return record
      ? { ...state, callsign: record.cs ?? state.callsign, detail: buildFlightDetail(record, airports, airlines) }
      : state;
  });
  return {
    states: enriched,
    day,
    hour,
    flights: records.length,
    records,
    airports,
    airlines,
    unavailableHours,
    days: [...catalog.days].sort((a, b) => b.date.localeCompare(a.date)),
  };
}
