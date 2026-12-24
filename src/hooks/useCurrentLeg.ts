import { useMemo } from 'react';
import { flightsOfAirframe } from '../services/flightHistory';
import { buildFlightDetail } from '../services/staticData';
import { useCatalogStore, useUiStore } from '../store';
import type { Flight } from '../types/flight';

/**
 * The flight with the callsign and details of the leg it is on at the clock's time. One airframe
 * flies several legs a day, so what was attached when the hour was loaded may belong to another.
 */
export function useCurrentLeg<T extends Flight | null>(flight: T): T {
  const { records, airports, airlines } = useCatalogStore();
  const minute = useUiStore((state) => (state.playbackTime ? Math.floor(state.playbackTime.getTime() / 60_000) : null));
  const icao24 = flight?.icao24;
  const legs = useMemo(() => (icao24 ? flightsOfAirframe(records, icao24) : []), [records, icao24]);
  // Between two legs the one just finished is still the better answer, unless the loaded hour already holds the
  // next one: the globe and the search list name that one, and the card has to agree with them.
  const leg = minute === null || legs.length < 2
    ? null
    : legs.filter((record) => record.dep.t < (minute + 1) * 60).at(-1) ?? legs[0];
  const finished = leg !== null && minute !== null && leg.arr.t <= minute * 60;
  const next = finished ? legs[legs.indexOf(leg) + 1] : undefined;
  const waiting = next !== undefined && next.id === flight?.detail?.recordId;
  return useMemo(() => {
    if (!flight || !leg || waiting || leg.id === flight.detail?.recordId) return flight;
    return { ...flight, callsign: leg.cs ?? flight.callsign, detail: buildFlightDetail(leg, airports, airlines) };
  }, [flight, leg, waiting, airports, airlines]);
}
