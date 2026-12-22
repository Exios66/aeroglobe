import { create } from 'zustand';
import type { Reference } from '../search/match';
import { indexTraffic, viewTraffic, type TrafficIndex, type TrafficMoment, type TrafficView } from '../search/traffic';
import type { FilterState } from '../types/filters';
import type { Flight } from '../types/flight';
import { DEFAULT_FILTERS } from '../utils/constants';
import { useCatalogStore } from './catalogStore';

interface FilterStoreState extends FilterState {
  setFilter: (partial: Partial<FilterState>) => void;
  resetFilters: () => void;
  filteredFlights: (flights: Map<string, Flight>) => Flight[];
}

/**
 * Keeps the last two results. React may still be rendering with the previous filters or time while
 * the next ones are being worked out, and the two must not push each other out.
 */
function rememberTwo<T>() {
  let entries: { key: unknown[]; value: T }[] = [];
  return (key: unknown[], make: () => T): T => {
    const known = entries.find((entry) => entry.key.every((part, i) => part === key[i]));
    if (known) return known.value;
    const value = make();
    entries = [{ key, value }, ...entries.slice(0, 1)];
    return value;
  };
}

const indexes = rememberTwo<TrafficIndex>();
const views = rememberTwo<TrafficView>();

const LAST_REPORTS: TrafficMoment = { fleet: null, project: false, time: null };

/**
 * The traffic at one moment: the aircraft that pass `filters`, and the counts for the filter panel.
 * The globe, the panels, search and the status line all ask here, so they share one pass over the fleet.
 */
export function trafficView(
  flights: Map<string, Flight>,
  filters: FilterState,
  reference: Reference,
  moment: TrafficMoment,
): TrafficView {
  const index = indexes([flights, moment.fleet, moment.project, moment.time], () => indexTraffic(flights, moment));
  return views([
    index, filters.airlines, filters.regions, filters.phases, filters.altitudeRange, filters.aircraftTypes,
    filters.statuses, filters.searchQuery, reference.airlines, reference.airports,
  ], () => viewTraffic(index, filters, reference));
}

export const useFilterStore = create<FilterStoreState>((set, get) => ({
  ...DEFAULT_FILTERS,
  setFilter: (partial) => set(partial),
  resetFilters: () => set({ ...DEFAULT_FILTERS }),
  filteredFlights: (flights) => trafficView(flights, get(), useCatalogStore.getState(), LAST_REPORTS).flights,
}));

/** How many groups of filters are narrowing the traffic. */
export function activeFilterCount(filters: FilterState): number {
  const [low, high] = filters.altitudeRange;
  const altitude = low !== DEFAULT_FILTERS.altitudeRange[0] || high !== DEFAULT_FILTERS.altitudeRange[1];
  const lists = [filters.airlines, filters.regions, filters.phases, filters.aircraftTypes, filters.statuses];
  return lists.filter((list) => list.length > 0).length + Number(altitude) + Number(filters.searchQuery.trim() !== '');
}
