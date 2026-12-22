import { useDeferredValue } from 'react';
import type { TrafficView } from '../search/traffic';
import { useCatalogStore, useFilterStore, useFlightStore } from '../store';
import { trafficView } from '../store/filterStore';

/**
 * The filtered traffic with its counts. Filtering follows the controls at low priority, so a
 * dragged altitude thumb keeps moving while 12,000 aircraft are sorted out behind it.
 */
export function useTraffic(): TrafficView {
  const flights = useFlightStore((state) => state.flights);
  const filters = useDeferredValue(useFilterStore());
  const reference = useCatalogStore();
  return trafficView(flights, filters, reference);
}

/** Every aircraft that passes the filters. */
export function useVisibleFlights() {
  return useTraffic().flights;
}
