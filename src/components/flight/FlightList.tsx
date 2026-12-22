import { useMemo, useState } from 'react';
import { useVisibleFlights } from '../../hooks/useVisibleFlights';
import { usePanelInert } from '../../hooks/usePanelInert';
import { useFilterStore, useFlightStore, useUiStore } from '../../store';
import { formatAltitude, formatFlightCount, formatSpeed } from '../../utils/format';
import { cn } from '../../utils/cn';

const PAGE_SIZE = 100;

type FlightListProps = {
  /** True until the first flights arrive, so an empty list is not mistaken for filters that match nothing. */
  isLoading?: boolean;
};

/** Lists the visible flights by altitude, one page at a time. */
export function FlightList({ isLoading = false }: FlightListProps) {
  const sidebarOpen = useUiStore((state) => state.sidebarOpen);
  const setSidebarOpen = useUiStore((state) => state.setSidebarOpen);
  const selectFlight = useFlightStore((state) => state.selectFlight);
  const filterKey = useFilterStore((state) => JSON.stringify([
    state.airlines, state.regions, state.altitudeRange, state.aircraftTypes,
    state.statuses, state.searchQuery,
  ]));
  const [pagination, setPagination] = useState({ filterKey, page: 0 });
  if (pagination.filterKey !== filterKey) {
    setPagination({ filterKey, page: 0 });
  }
  const flights = useVisibleFlights();
  const waiting = useFlightStore((state) => state.flights.size === 0) && isLoading;

  const sortedFlights = useMemo(() => {
    return [...flights].sort((left, right) => (right.baroAltitude ?? 0) - (left.baroAltitude ?? 0));
  }, [flights]);
  const lastPage = Math.max(0, Math.ceil(sortedFlights.length / PAGE_SIZE) - 1);
  const page = pagination.filterKey === filterKey ? Math.min(pagination.page, lastPage) : 0;
  const start = page * PAGE_SIZE;
  const pageFlights = sortedFlights.slice(start, start + PAGE_SIZE);
  const inertAsideRef = usePanelInert<HTMLElement>(!sidebarOpen);

  return (
    <aside
      ref={inertAsideRef}
      aria-label="Air Traffic"
      className={cn(
        'absolute right-4 top-20 z-40 flex h-[calc(100dvh-7rem)] w-80 flex-col overflow-hidden rounded-3xl border border-white/10 bg-slate-950/85 p-4 shadow-glass backdrop-blur transition',
        'max-md:inset-x-3 max-md:bottom-[max(0.75rem,env(safe-area-inset-bottom))] max-md:right-auto max-md:top-44 max-md:h-auto max-md:w-auto',
        sidebarOpen ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-[120%] opacity-0',
      )}
    >
      <div className="mb-4 flex shrink-0 items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-white">Air Traffic</div>
          <div className="text-xs text-slate-400">{waiting ? 'Loading…' : formatFlightCount(sortedFlights.length)}</div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-300 transition hover:text-white"
        >
          Hide
        </button>
      </div>

      <div key={`${filterKey}:${page}`} className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {pageFlights.map((flight) => (
          <button
            key={flight.icao24}
            type="button"
            onClick={() => selectFlight(flight.icao24)}
            className="w-full rounded-2xl border border-white/5 bg-white/[0.03] p-3 text-left transition hover:border-cyan-400/30 hover:bg-white/[0.05]"
          >
            <div className="mb-1 flex items-center justify-between gap-3">
              <div className="text-sm font-medium text-white">
                {flight.callsign?.trim() || flight.icao24.toUpperCase()}
              </div>
              <div className="text-xs text-slate-400">
                {flight.detail?.airlineIata || flight.originCountry}
              </div>
            </div>
            <div className="mb-2 text-xs text-slate-400">
              {flight.detail
                ? `${flight.detail.originIata} -> ${flight.detail.destinationIata}`
                : `${flight.originCountry} airspace`}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>{formatAltitude(flight.baroAltitude)}</span>
              <span>{formatSpeed(flight.velocity)}</span>
            </div>
          </button>
        ))}

        {sortedFlights.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-slate-400">
            {waiting ? 'Loading flights…' : 'No flights match the current filters.'}
          </div>
        )}
      </div>
      {sortedFlights.length > PAGE_SIZE && (
        <div className="mt-3 flex shrink-0 items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs text-slate-400">
          <span>{start + 1}–{Math.min(start + PAGE_SIZE, sortedFlights.length)} of {sortedFlights.length.toLocaleString()}</span>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Previous flights"
              disabled={page === 0}
              onClick={() => setPagination({ filterKey, page: page - 1 })}
              className="rounded-full border border-white/10 px-2 py-1 disabled:opacity-30"
            >
              Previous
            </button>
            <button
              type="button"
              aria-label="Next flights"
              disabled={page === lastPage}
              onClick={() => setPagination({ filterKey, page: page + 1 })}
              className="rounded-full border border-white/10 px-2 py-1 disabled:opacity-30"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
