import { useDeferredValue } from 'react';
import type { TrafficView } from '../search/traffic';
import { useCatalogStore, useFilterStore, useFlightStore, useSettingsStore, useTrafficTime } from '../store';
import { trafficView } from '../store/filterStore';

/**
 * The traffic at the clock's time: what passes the filters, with its counts. It follows the
 * controls and the clock at low priority, so a dragged thumb keeps moving while 12,000 aircraft are
 * sorted out behind it.
 */
export function useTraffic(): TrafficView {
  const flights = useFlightStore((state) => state.flights);
  const fleet = useFlightStore((state) => state.fleet);
  const project = useSettingsStore((state) => state.settings.projectMotion);
  const reference = useCatalogStore();
  const time = useTrafficTime((state) => state.time);
  const filters = useFilterStore();
  const laterTime = useDeferredValue(time);
  const laterFilters = useDeferredValue(filters);
  // New data is shown at once: the time of the data it replaces means nothing to it.
  const isNew = useDeferredValue(flights) !== flights;
  return trafficView(flights, isNew ? filters : laterFilters, reference, { fleet, project, time: isNew ? time : laterTime });
}
