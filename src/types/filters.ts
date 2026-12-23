import type { FlightPhase } from '../sim/phase';
import type { FlightStatus } from './flight';

export type RegionCode =
  | 'north-america'
  | 'south-america'
  | 'europe'
  | 'asia'
  | 'africa'
  | 'oceania'
  | 'middle-east';

export interface FilterState {
  /** ICAO airline codes, as they start a callsign: "DAL". */
  airlines: string[];
  regions: RegionCode[];
  phases: FlightPhase[];
  /** In feet. An end at the limit of the scale is open: it takes in everything beyond. */
  altitudeRange: [number, number];
  aircraftTypes: string[];
  statuses: FlightStatus[];
  /** Set only by "Show only matches"; typing in the search box does not touch it. */
  searchQuery: string;
}
