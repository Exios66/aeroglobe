/**
 * The recorded data's file format, as the pipeline writes it and the browser reads it. The hour chunks
 * are in trackCodec.ts; docs/design/historical-data.md describes the whole layout.
 */

/** Raised whenever a change would make an older page misread the files. */
export const SCHEMA_VERSION = 2;

/** Largest compressed hour file, in bytes. The busiest hour of the world fits in it with paths true to 300 m. */
export const MAX_HOUR_BYTES = 3_000_000;

/** One end of a recorded flight: the nearest airport, when there was one, and how sure that is. */
export interface AirportEnd {
  ap: string | null;
  t: number;
  conf: 'ground' | 'inferred' | 'unknown';
}

/** One leg in `flights/<date>.json`: its aircraft, both ends, and the UTC hours whose files hold it. */
export interface FlightRecord {
  id: string;
  icao24: string;
  cs: string | null;
  r: string | null;
  ty: string | null;
  al: string | null;
  dep: AirportEnd;
  arr: AirportEnd;
  km: number;
  maxAltFt: number;
  hours: number[];
}

export interface CatalogHour {
  h: number;
  file: string;
  bytes: number;
  aircraft: number;
}

export interface CatalogDay {
  date: string;
  source: string;
  attribution: string;
  featured: boolean;
  hours: CatalogHour[];
  flightsFile: string;
}

/** `catalog.json`, the one file with a fixed name: it says where the others are. */
export interface Catalog {
  schemaVersion: typeof SCHEMA_VERSION;
  generatedAt: string;
  days: CatalogDay[];
  airportsFile: string;
  airlinesFile: string;
  timezonesFile: string;
}

/** Compact airport row from `ref/airports.json`. */
export type AirportRow = [
  icao: string,
  iata: string | null,
  name: string,
  city: string,
  country: string,
  lat: number,
  lon: number,
  elevFt: number,
  tz: string | null,
];

/** Compact airline row from `ref/airlines.json`. */
export type AirlineRow = [icao: string, iata: string | null, name: string, callsign: string | null];
