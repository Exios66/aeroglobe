import { useMemo } from 'react';
import { airportCode } from '../../search/routeQuery';
import { flightDurationMinutes, flightsOfAirframe, hourOf } from '../../services/flightHistory';
import { recordedRoute, type AirportRow, type FlightRecord } from '../../services/staticData';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../../store';
import { cn } from '../../utils/cn';
import { clockZone, formatClock, formatDuration } from '../../utils/format';

type AircraftHistoryPanelProps = {
  icao24: string | null;
  /** The flight on the card. Without it, the row that holds the loaded track is marked. */
  currentId?: string;
};

/** The ends that are known, in words when one is missing; empty when neither is. */
function describeRoute(record: FlightRecord, airports: Map<string, AirportRow>): string {
  const { dep, arr } = recordedRoute(record);
  if (dep && arr) return `${airportCode(dep, airports)} → ${airportCode(arr, airports)}`;
  if (dep) return `From ${airportCode(dep, airports)}`;
  return arr ? `To ${airportCode(arr, airports)}` : '';
}

/**
 * Every flight of the selected airframe in the loaded day, earliest first. Choosing one moves the
 * clock to its departure and plays it. Hidden when there is nothing to add to the card: no
 * flights, or a single one whose airports are unknown.
 */
export function AircraftHistoryPanel({ icao24, currentId }: AircraftHistoryPanelProps) {
  const records = useCatalogStore((state) => state.records);
  const airports = useCatalogStore((state) => state.airports);
  const selectFlight = useFlightStore((state) => state.selectFlight);
  const trackStart = useFlightStore((state) => (icao24 ? state.flights.get(icao24)?.track?.[0]?.timestamp : undefined));
  const clock = useSettingsStore((state) => state.settings.clock);
  const history = useMemo(() => (icao24 ? flightsOfAirframe(records, icao24) : []), [records, icao24]);

  if (history.length === 0 || (history.length === 1 && !describeRoute(history[0], airports))) return null;

  return (
    <section aria-label="Aircraft history" className="border-t border-line/15 py-4">
      <h3 className="mb-1 font-bold">
        {history.length === 1 ? 'This aircraft’s flight that day' : `This aircraft’s ${history.length} flights that day`}
      </h3>
      <ul className="-mx-2">
        {history.map((record) => {
          const active = currentId !== undefined
            ? record.id === currentId
            : trackStart !== undefined && trackStart >= record.dep.t && trackStart <= record.arr.t;
          return (
            <li key={record.id}>
              <button
                type="button"
                aria-current={active || undefined}
                onClick={() => seekToFlight(record, selectFlight)}
                className={cn(
                  'flex min-h-10 w-full items-baseline justify-between gap-3 rounded-control px-2 py-2 text-left transition hover:bg-raised/60',
                  active && 'bg-raised/60',
                )}
              >
                <span className="min-w-0 truncate">
                  {describeRoute(record, airports) || record.cs?.trim() || record.icao24.toUpperCase()}
                </span>
                <span className="figures shrink-0 text-[0.8125rem] text-muted">
                  {formatClock(record.dep.t * 1000, clock)} {clockZone(clock, record.dep.t * 1000)}, {formatDuration(flightDurationMinutes(record) * 60)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Selects the airframe, moves the clock to that flight's departure and plays from there. */
export function seekToFlight(record: FlightRecord, selectFlight: (icao24: string | null) => void): void {
  const ui = useUiStore.getState();
  const { dayDate } = useCatalogStore.getState();
  // A flight in the air at midnight left the day before, which this day's files do not cover.
  const midnight = dayDate ? Date.parse(`${dayDate}T00:00:00.000Z`) : -Infinity;
  const depTime = Math.max(record.dep.t * 1000, midnight);
  const depHour = hourOf(depTime / 1000);
  selectFlight(record.icao24);
  // Another hour that is still loading would take over the clock when it arrives.
  const isLeaving = ui.selectedHour !== null && ui.selectedHour !== depHour;
  if (ui.loadedHour === depHour && !isLeaving) {
    ui.seek(depTime);
    ui.setPlaybackPlaying(true);
  } else {
    // Choosing an hour pauses playback and loads a new file, so the departure time travels as a
    // pending seek and is applied once that file is in.
    ui.setPendingSeek({ time: new Date(depTime), playing: true });
    ui.setSelectedHour(depHour);
  }
}
