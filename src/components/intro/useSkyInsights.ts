import { openingTime, skyInsights, type SkyInsights } from '../../sim/insights';
import type { Fleet } from '../../sim/fleet';
import type { AirportRow } from '../../services/staticData';
import { useCatalogStore, useFlightStore, useUiStore } from '../../store';

/** The introduction and the tour quote the same numbers, so they are worked out once per recording. */
let cached: { fleet: Fleet; airports: Map<string, AirportRow>; time: number; insights: SkyInsights } | null = null;

/** Numbers for the instant the recording opens on; null until there is a recording with a time range. */
export function useSkyInsights(wanted: boolean): SkyInsights | null {
  const fleet = useFlightStore((state) => state.fleet);
  const airports = useCatalogStore((state) => state.airports);
  const time = useUiStore((state) => (state.timeWindow ? openingTime(state.timeWindow) : null));
  if (!wanted || !fleet || !fleet.count || time === null) return null;
  if (cached?.fleet !== fleet || cached.airports !== airports || cached.time !== time) {
    cached = { fleet, airports, time, insights: skyInsights(fleet.flights, time, airports.values()) };
  }
  return cached.insights;
}
