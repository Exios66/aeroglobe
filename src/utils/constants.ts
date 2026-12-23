import { ALTITUDE_MAX_FT } from '../theme/altitude';
import type { FilterState, RegionCode } from '../types/filters';

export const DEFAULT_ALTITUDE_RANGE: [number, number] = [0, ALTITUDE_MAX_FT];
export const DEFAULT_FILTERS: FilterState = {
  airlines: [],
  regions: [],
  phases: [],
  altitudeRange: DEFAULT_ALTITUDE_RANGE,
  aircraftTypes: [],
  statuses: [],
  searchQuery: '',
};

export const FLIGHT_POLL_INTERVAL_MS = 15000;
export const RATE_LIMIT_BACKOFF_MS = 60000;
export const SEARCH_DEBOUNCE_MS = 300;

export const REGION_LABELS: Record<RegionCode, string> = {
  'north-america': 'North America',
  'south-america': 'South America',
  europe: 'Europe',
  asia: 'Asia',
  africa: 'Africa',
  oceania: 'Oceania',
  'middle-east': 'Middle East',
};

/**
 * Rough outlines, [longitude, latitude], drawn through open water and along land borders so that
 * no two overlap. Türkiye, Cyprus and the Caucasus count as Europe, Central America and Hawaii as
 * North America, Indonesia as Asia. Mid-ocean traffic belongs to none.
 */
export const REGION_OUTLINES: Record<RegionCode, [number, number][]> = {
  'north-america': [
    [-170, 50], [-170, 72], [-140, 84], [-20, 84], [-12, 78], [-30, 66], [-42, 58], [-50, 42], [-62, 30],
    [-58, 18], [-59, 11.6], [-71, 12.8], [-77, 9], [-78, 7], [-84, 5], [-95, 12], [-110, 18], [-125, 30],
    [-150, 17], [-163, 17], [-163, 25], [-140, 40], [-135, 50],
  ],
  'south-america': [
    [-59, 11.6], [-71, 12.8], [-77, 9], [-78, 7], [-82, 3], [-92, 1], [-92, -2], [-82, -8], [-76, -20],
    [-78, -57], [-62, -57], [-50, -38], [-33, -12], [-32, -3], [-48, 6],
  ],
  europe: [
    [-32, 36], [-32, 41], [-26, 62], [-26, 67], [0, 82], [60, 82], [68, 69], [60, 55], [55, 50], [50, 44.5],
    [50, 41], [48, 39.7], [44.5, 39.5], [42.5, 37.2], [36, 36], [35, 35], [32.5, 33.5], [31, 33], [20, 34],
    [12, 34.5], [10, 38], [0, 36.5], [-6, 35.9], [-12, 34],
  ],
  asia: [
    [60, 55], [68, 69], [60, 82], [180, 82], [180, 60], [165, 50], [150, 42], [145, 20], [140, 5], [141, 0],
    [141, -9.3], [128, -10], [118, -12], [104, -10], [92, 5], [80, 3], [72, -2], [68, 8], [62, 22], [62, 25],
    [63.3, 27], [61, 31], [60.5, 36.5], [54, 38], [48, 39.7], [50, 41], [50, 44.5], [55, 50],
  ],
  africa: [
    [-26, 15], [-19, 28], [-20, 33], [-12, 34], [-6, 35.9], [0, 36.5], [10, 38], [12, 34.5], [20, 34], [31, 33],
    [32.5, 31.5], [34.2, 27.8], [38, 21], [43, 12.2], [52, 13], [60, -5], [58, -25], [35, -38], [15, -38],
    [5, -5], [-10, 2], [-26, 10],
  ],
  oceania: [
    [141, 0], [141, -9.3], [128, -10], [118, -12], [104, -10], [112, -38], [140, -50], [180, -55], [180, 15],
    [145, 15],
  ],
  'middle-east': [
    [31, 33], [32.5, 33.5], [35, 35], [36, 36], [42.5, 37.2], [44.5, 39.5], [48, 39.7], [54, 38], [60.5, 36.5],
    [61, 31], [63.3, 27], [62, 25], [62, 22], [52, 13], [43, 12.2], [38, 21], [34.2, 27.8], [32.5, 31.5],
  ],
};

export const STATUS_OPTIONS = [
  { value: 'active', label: 'In progress' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'landed', label: 'Landed' },
  { value: 'diverted', label: 'Diverted' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;
