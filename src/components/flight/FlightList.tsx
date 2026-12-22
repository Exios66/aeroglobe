import { useEffect, useMemo, useRef, useState } from 'react';
import { useOnePanel } from '../../hooks/useMediaQuery';
import { useTraffic } from '../../hooks/useTraffic';
import { flightLabel, operatorName } from '../../search/match';
import { useCatalogStore, useFilterStore, useFlightStore, useSettingsStore, useUiStore } from '../../store';
import { activeFilterCount } from '../../store/filterStore';
import { altitudeCss } from '../../theme/altitude';
import type { Flight } from '../../types/flight';
import { cn } from '../../utils/cn';
import { countryName, formatAltitude, formatFlightCount, formatSpeed } from '../../utils/format';
import { formatClockWithZone } from '../timeline/clock';
import { REGION_LABELS } from '../../utils/constants';
import { getRegionForCoordinates, isPlausibleAltitude, metersToFeet } from '../../utils/geo';
import { ALTITUDE_TONE } from '../ui/altitudeTone';
import { Button } from '../ui/Button';
import { Drawer, focusDrawerHeading } from '../ui/Drawer';
import { IconButton } from '../ui/IconButton';
import { Segmented } from '../ui/Segmented';
import { useSimulated } from './useSimulated';

const PAGE_SIZE = 100;

type SortKey = 'altitude' | 'speed' | 'callsign';

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'altitude', label: 'Altitude' },
  { value: 'speed', label: 'Speed' },
  { value: 'callsign', label: 'Callsign' },
];

/** Altitude for sorting: faulty and missing reports go last. */
const altitudeRank = ({ baroAltitude }: Flight) => (baroAltitude !== null && isPlausibleAltitude(baroAltitude) ? baroAltitude : -1);

/** Where an aircraft is, for those that say nothing about who flies them. */
function whereabouts(flight: Flight): string {
  const region = getRegionForCoordinates(flight.longitude, flight.latitude);
  if (!region) return 'Over open ocean';
  return `${flight.onGround ? 'In' : 'Over'} ${region === 'middle-east' ? 'the ' : ''}${REGION_LABELS[region]}`;
}

const COMPARE: Record<SortKey, (a: Flight, b: Flight) => number> = {
  altitude: (a, b) => altitudeRank(b) - altitudeRank(a),
  speed: (a, b) => (b.velocity ?? 0) - (a.velocity ?? 0),
  callsign: (a, b) => {
    const left = flightLabel(a);
    const right = flightLabel(b);
    return left < right ? -1 : Number(left > right);
  },
};

/** The Traffic drawer: every aircraft that passes the filters, a hundred at a time. */
export function FlightList() {
  const open = useUiStore((state) => state.drawer === 'traffic');
  const resetFilters = useFilterStore((state) => state.resetFilters);
  const traffic = useTraffic();
  const [sort, setSort] = useState<SortKey>('altitude');
  const [held, setHeld] = useState(false);
  const listed = useRef(traffic);
  // While the clock runs the order keeps changing. Rows stay put under a pointer or the keyboard
  // focus, and nothing is sorted while the drawer is closed.
  const hold = held && traffic.filters === listed.current.filters && traffic.loaded === listed.current.loaded;
  if (open && !hold) listed.current = traffic;
  const { flights, filters, total, time } = listed.current;

  const sorted = useMemo(() => [...flights].sort(COMPARE[sort]), [flights, sort]);
  const [paging, setPaging] = useState({ filters, sort, page: 0 });
  const lastPage = Math.max(0, Math.ceil(sorted.length / PAGE_SIZE) - 1);
  // Another choice of filters or order starts at its first page.
  const page = paging.filters === filters && paging.sort === sort ? Math.min(paging.page, lastPage) : 0;
  const start = page * PAGE_SIZE;

  useEffect(() => {
    if (!open) setHeld(false);
  }, [open]);

  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (start > 0) listRef.current?.scrollIntoView?.({ block: 'start' });
  }, [start]);

  return (
    <Drawer
      id="traffic"
      title="Traffic"
      summary={activeFilterCount(filters)
        ? `${flights.length.toLocaleString('en-US')} of ${formatFlightCount(total)}`
        : formatFlightCount(flights.length)}
      footer={sorted.length > PAGE_SIZE && (
        <div className="-my-1 flex items-center justify-between">
          <span className="figures text-[0.8125rem] text-muted">
            {`${start + 1}–${Math.min(start + PAGE_SIZE, sorted.length)} of ${sorted.length.toLocaleString('en-US')}`}
          </span>
          <span className="flex">
            <IconButton icon="back" label="Previous flights" disabled={page === 0} onClick={() => setPaging({ filters, sort, page: page - 1 })} />
            <IconButton icon="forward" label="Next flights" className="-mr-2" disabled={page === lastPage} onClick={() => setPaging({ filters, sort, page: page + 1 })} />
          </span>
        </div>
      )}
    >
      {sorted.length === 0 ? (
        <div className="py-2">
          <p>{total === 0 ? 'No aircraft are on the globe.' : 'No aircraft pass the current filters.'}</p>
          {total > 0 && <Button className="mt-3" onClick={() => {
            resetFilters();
            focusDrawerHeading('traffic');
          }}>Clear all filters</Button>}
        </div>
      ) : (
        <>
          <Segmented label="Sort by" labelHidden value={sort} options={SORTS} onChange={setSort} />
          <Moment time={time} />
          <ul
            ref={listRef}
            className="-mx-3"
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            {sorted.slice(start, start + PAGE_SIZE).map((flight) => <FlightRow key={flight.icao24} flight={flight} />)}
          </ul>
        </>
      )}
    </Drawer>
  );
}

/** The instant the rows describe, and whether anything was observed then. */
function Moment({ time }: { time: number | null }) {
  const simulated = useSimulated();
  const clock = useSettingsStore((state) => state.settings.clock);
  const projected = useUiStore((state) => time !== null && state.timeWindow !== null && time > state.timeWindow.recordedEnd);
  if (time === null) return <p className="my-2 text-xs text-muted">Each aircraft as last reported.</p>;
  const kind = projected ? ', projected' : simulated ? ', simulated' : '';
  return (
    <p className={cn('figures my-2 text-xs', projected ? 'text-projected' : 'text-muted')}>
      {`Each aircraft at ${formatClockWithZone(time, clock)}${kind}`}
    </p>
  );
}

function FlightRow({ flight }: { flight: Flight }) {
  const selected = useFlightStore((state) => state.selectedFlightId === flight.icao24);
  const airlines = useCatalogStore((state) => state.airlines);
  const units = useSettingsStore((state) => state.settings.units);
  const palette = useSettingsStore((state) => state.settings.altitudePalette);
  const onePanel = useOnePanel();
  const { detail } = flight;
  const route = detail?.originIata && detail.destinationIata ? `${detail.originIata} → ${detail.destinationIata}` : '';
  const near = detail?.nearAirport;
  const who = operatorName(flight, airlines) ?? (countryName(flight.originCountry) || whereabouts(flight));
  const where = route || (near ? `Near ${near.iata ?? near.icao}` : '');

  return (
    <li>
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={() => {
          useFlightStore.getState().selectFlight(flight.icao24);
          // The card needs the drawer’s place, even when this aircraft was the selected one already.
          if (onePanel) useUiStore.getState().setDrawer(null);
        }}
        className={cn(
          'relative grid w-full grid-cols-[1fr_auto] items-baseline gap-x-3 rounded-control px-3 py-2 text-left transition hover:bg-raised/60',
          selected && 'bg-raised',
        )}
      >
        {selected && <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-accent" />}
        <span className="truncate font-bold">{flightLabel(flight)}</span>
        <span className="figures flex items-center gap-2 text-[0.8125rem]">
          <span
            aria-hidden="true"
            className={cn('h-3 w-1 rounded-full', ALTITUDE_TONE)}
            style={{ background: altitudeCss(metersToFeet(flight.baroAltitude), palette) }}
          />
          {flight.onGround ? 'On the ground' : formatAltitude(flight.baroAltitude, units)}
        </span>
        <span className="truncate text-xs text-muted">
          {who}
          {where && <span className="ml-2 text-ink/85">{where}</span>}
        </span>
        <span className="figures text-right text-xs text-muted">{formatSpeed(flight.velocity, units)}</span>
      </button>
    </li>
  );
}
