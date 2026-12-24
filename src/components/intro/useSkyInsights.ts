import { openingTime, skyInsights, type SkyInsights } from '../../sim/insights';
import type { Fleet } from '../../sim/fleet';
import type { AirlineRow, AirportRow } from '../../services/staticData';
import { useCatalogStore, useFlightStore, useUiStore } from '../../store';

/** The introduction and the tour quote the same numbers, so they are worked out once per recording. */
let cached: {
  fleet: Fleet; airports: Map<string, AirportRow>; airlines: Map<string, AirlineRow>; time: number; insights: SkyInsights;
} | null = null;

/** Numbers for the instant the recording opens on; null until there is a recording with a time range. */
export function useSkyInsights(wanted: boolean): SkyInsights | null {
  const fleet = useFlightStore((state) => state.fleet);
  const airports = useCatalogStore((state) => state.airports);
  const airlines = useCatalogStore((state) => state.airlines);
  const time = useUiStore((state) => (state.timeWindow ? openingTime(state.timeWindow) : null));
  if (!wanted || !fleet || !fleet.count || time === null) return null;
  if (cached?.fleet !== fleet || cached.airports !== airports || cached.airlines !== airlines || cached.time !== time) {
    cached = { fleet, airports, airlines, time, insights: skyInsights(fleet.flights, time, airports.values(), airlines) };
  }
  return cached.insights;
}
