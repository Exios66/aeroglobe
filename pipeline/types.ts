export type { AirportEnd, Catalog, CatalogDay, CatalogHour, FlightRecord } from '../shared/dataFormat';

export interface TrackPoint {
  t: number;
  lat: number;
  lon: number;
  altFt: number | null;
  ground: boolean;
  gsKt: number;
  trk: number;
  cs: string | null;
}

export interface RawTrack {
  id: string;
  reg: string | null;
  type: string | null;
  category: string | null;
  points: TrackPoint[];
}

export interface SimplifyOptions {
  minSpacingS: number;
  horizM: number;
  vertFt: number;
}

export const DEFAULT_SIMPLIFY: SimplifyOptions = { minSpacingS: 20, horizM: 150, vertFt: 100 };
