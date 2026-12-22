import { create } from 'zustand';
import type { Reference } from '../search/match';
import { viewTraffic, type TrafficView } from '../search/traffic';
import type { FilterState } from '../types/filters';
import type { Flight } from '../types/flight';
import { DEFAULT_FILTERS } from '../utils/constants';
import { useCatalogStore } from './catalogStore';

interface FilterStoreState extends FilterState {
  setFilter: (partial: Partial<FilterState>) => void;
  resetFilters: () => void;
  filteredFlights: (flights: Map<string, Flight>) => Flight[];
}

/** The last view, so the globe, the traffic list and the filter panel share one pass over the fleet. */
let cached: { key: unknown[]; view: TrafficView } | null = null;

/** Aircraft that pass `filters`, and the counts for the filter panel. */
export function trafficView(flights: Map<string, Flight>, filters: FilterState, reference: Reference): TrafficView {
  const key = [
    flights, filters.airlines, filters.regions, filters.phases, filters.altitudeRange, filters.aircraftTypes,
    filters.statuses, filters.searchQuery, reference.airlines, reference.airports,
  ];
  if (!cached || key.some((part, i) => part !== cached?.key[i])) {
    cached = { key, view: viewTraffic(flights, filters, reference) };
  }
  return cached.view;
}

export const useFilterStore = create<FilterStoreState>((set, get) => ({
  ...DEFAULT_FILTERS,
  setFilter: (partial) => set(partial),
  resetFilters: () => set({ ...DEFAULT_FILTERS }),
  filteredFlights: (flights) => trafficView(flights, get(), useCatalogStore.getState()).flights,
}));

/** How many groups of filters are narrowing the traffic. */
export function activeFilterCount(filters: FilterState): number {
  const [low, high] = filters.altitudeRange;
  const altitude = low !== DEFAULT_FILTERS.altitudeRange[0] || high !== DEFAULT_FILTERS.altitudeRange[1];
  const lists = [filters.airlines, filters.regions, filters.phases, filters.aircraftTypes, filters.statuses];
  return lists.filter((list) => list.length > 0).length + Number(altitude) + Number(filters.searchQuery.trim() !== '');
}
