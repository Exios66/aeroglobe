import { useId, useMemo, useRef, useState } from 'react';
import { useGlobeApi } from '../../globe/globeApi';
import { useOnePanel } from '../../hooks/useMediaQuery';
import { useSearch } from '../../hooks/useSearch';
import { useTraffic } from '../../hooks/useTraffic';
import { flightsOfAirframe } from '../../services/flightHistory';
import { exampleQueries, type AirportHit, type RouteHit } from '../../search/places';
import { useCatalogStore, useFilterStore, useFlightStore, useSettingsStore, useUiStore } from '../../store';
import type { FlightSearchResult } from '../../types/flight';
import { cn } from '../../utils/cn';
import { countryName, formatAltitude } from '../../utils/format';
import { seekToFlight } from '../flight/AircraftHistoryPanel';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import { useFeed } from '../layout/feed';
import { SearchResults, type SearchGroup, type SearchOption } from './SearchResults';

/** Low enough to see runways and approach traffic, high enough to see the city around them. */
const AIRPORT_VIEW_HEIGHT_M = 90_000;

const SEARCH_HINT = 'Search by callsign, operator, city, airport code, or a pair of airports.';

/**
 * Selects a flight. One outside the loaded hour is reached by moving the clock to its departure.
 */
function chooseFlight(result: FlightSearchResult): void {
  const { flights, selectFlight } = useFlightStore.getState();
  const { records } = useCatalogStore.getState();
  const loaded = flights.get(result.icao24);
  const record = result.recordId
    ? records.find((candidate) => candidate.id === result.recordId)
    : loaded ? undefined : flightsOfAirframe(records, result.icao24)[0];
  const hour = useUiStore.getState().loadedHour;
  if (record && !(loaded && hour !== null && record.hours.includes(hour))) seekToFlight(record, selectFlight);
  else selectFlight(result.icao24);
}

/**
 * Search over flights, routes and airports, as an ARIA combobox: focus stays in the field and the
 * arrow keys move through the results. Typing never changes the globe; "Show only" does.
 */
export function SearchBar() {
  const [query, setQuery] = useState('');
  /** Set after an airport is chosen: the list then shows its traffic. */
  const [airport, setAirport] = useState<AirportHit | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const search = useSearch(query, airport?.icao ?? null);
  const applied = useFilterStore((state) => state.searchQuery);
  const setFilter = useFilterStore((state) => state.setFilter);
  const flights = useFlightStore((state) => state.flights);
  const traffic = useTraffic();
  const catalog = useCatalogStore();
  const days = useUiStore((state) => state.dataDays);
  const selectedDay = useUiStore((state) => state.selectedDataDay);
  const { isLoading, retry } = useFeed();
  const units = useSettingsStore((state) => state.settings.units);
  const onePanel = useOnePanel();
  const examples = useMemo(
    () => (open ? exampleQueries(flights, catalog.records, catalog) : []),
    [open, flights, catalog],
  );

  const change = (text: string) => {
    setQuery(text);
    setAirport(null);
    setActive(-1);
    setOpen(true);
    // An applied text filter belongs to the text that made it.
    if (applied && text.trim() === '') setFilter({ searchQuery: '' });
  };
  const finish = () => {
    setOpen(false);
    setActive(-1);
  };

  /** The simulated day, the only one sure to have routes and whole flights, while another is on the globe. */
  const simulatedDay = catalog.dayDate === null
    ? undefined
    : days.find((day) => day.source === 'simulated' && day.date !== catalog.dayDate);
  const openSimulatedDay = () => {
    if (!simulatedDay) return;
    const ui = useUiStore.getState();
    // The opening title describes the day that is about to leave.
    ui.setIntroOpen(false);
    // Already chosen but not on the globe: it failed to load, and choosing it again would change nothing.
    if (ui.selectedDataDay === simulatedDay.date) retry();
    else ui.setSelectedDataDay(simulatedDay.date);
  };
  const openingDay = isLoading && simulatedDay !== undefined && simulatedDay.date === selectedDay;

  const airportOption = (hit: AirportHit): SearchOption => ({
    key: `airport-${hit.icao}`,
    kind: 'airport',
    title: hit.code,
    detail: [hit.name, countryName(hit.country)].filter(Boolean).join(', '),
    choose: () => {
      // The opening title would lie over the place, and the camera would leave room for it.
      useUiStore.getState().setIntroOpen(false);
      useGlobeApi.getState().api?.flyOver({ longitude: hit.longitude, latitude: hit.latitude, height: AIRPORT_VIEW_HEIGHT_M });
      setQuery(hit.code);
      setAirport(hit);
      setActive(-1);
    },
  });

  const groups: SearchGroup[] = [];
  const group = (title: string, options: SearchOption[]) => {
    if (options.length) groups.push({ title, options });
  };
  const height = (icao24: string) => {
    const flight = traffic.find(icao24);
    if (!flight) return undefined;
    return flight.onGround ? 'On the ground' : formatAltitude(flight.baroAltitude, units);
  };
  const flightOption = (result: FlightSearchResult): SearchOption => ({
    key: `flight-${result.recordId ?? result.icao24}`,
    kind: 'flight',
    title: result.flightNumber,
    detail: result.airline || undefined,
    aside: result.route || height(result.icao24),
    choose: () => {
      chooseFlight(result);
      // The card needs the drawer’s place, even when this flight was the selected one already.
      if (onePanel) useUiStore.getState().setDrawer(null);
      finish();
    },
  });

  if (query.trim().length < 2) {
    group('Try one of these', [
      ...examples.map(({ query: example, finds }): SearchOption => ({
        key: `example-${example}`,
        kind: 'hint',
        title: example,
        detail: finds,
        choose: () => change(example),
      })),
      ...(simulatedDay && !openingDay ? [{
        key: 'simulated-day',
        kind: 'day' as const,
        title: 'See a full simulated day',
        detail: 'Flights from takeoff to landing, with routes',
        choose: () => {
          openSimulatedDay();
          finish();
        },
      }] : []),
    ]);
  } else if (airport) {
    for (const { title, results } of search.airportGroups) group(title, results.map(flightOption));
  } else {
    const flightOptions = search.results.map(flightOption);
    if (search.total > 1 && !search.isSearching) {
      flightOptions.push({
        key: 'show-only',
        kind: 'filter',
        title: `Show only the ${search.total.toLocaleString('en-US')} on the globe now`,
        detail: 'Hides the rest until you clear the filter',
        choose: () => {
          setFilter({ searchQuery: search.text });
          finish();
        },
      });
    }
    group('Flights', flightOptions);
    group('Routes', search.routes.map((route: RouteHit) => ({
      key: `route-${route.dep}-${route.arr}`,
      kind: 'route',
      title: route.label,
      detail: route.cities,
      aside: route.flights === 1 ? '1 flight' : `${route.flights} flights`,
      choose: () => change(route.label.replace(' → ', '-')),
    })));
    group('Airports', search.airports.map(airportOption));
    if (search.emptyRoute) {
      const { from, to, dayHasRoutes } = search.emptyRoute;
      if (!dayHasRoutes && simulatedDay && !openingDay && from.icao !== to.icao) {
        // The list stays open, and so does the text: it is searched again once the day has loaded.
        group('Routes', [{
          key: 'simulated-day',
          kind: 'day',
          title: 'Open the simulated day',
          detail: `Looks for ${from.code} to ${to.code} there`,
          choose: openSimulatedDay,
        }]);
      }
      group('Airports', (from.icao === to.icao ? [from] : [from, to]).map(airportOption));
    }
    if (search.suggestion) {
      const { suggestion } = search;
      group('Did you mean', [{ key: 'suggestion', kind: 'hint', title: suggestion, choose: () => change(suggestion) }]);
    }
  }
  const options = groups.flatMap((entry) => entry.options);
  const current = active < options.length ? active : -1;

  /** Why the query itself found nothing, and what to do about it. */
  let empty: { message: string; hint: string | null } | null = null;
  const settled = query.trim().length > 1 && !search.isSearching;
  if (settled && !airport && search.emptyRoute) {
    const { from, to, dayHasRoutes } = search.emptyRoute;
    if (from.icao === to.icao) empty = { message: `That route starts and ends at ${from.code}.`, hint: 'You can look at the airport instead.' };
    else if (openingDay) empty = { message: 'Opening the simulated day.', hint: null };
    else if (dayHasRoutes) {
      empty = { message: `No flights from ${from.code} to ${to.code} on this day.`, hint: 'You can look at either airport instead.' };
    } else {
      empty = {
        message: 'No routes are available for this recording.',
        hint: simulatedDay ? 'The simulated day has routes, but not every pair.' : 'You can look at either airport instead.',
      };
    }
  } else if (settled && airport && !options.length) {
    empty = { message: `No flights to or from ${airport.name} are in this recording.`, hint: SEARCH_HINT };
  } else if (settled && (!options.length || search.suggestion)) {
    empty = { message: `Nothing matches “${search.text}”.`, hint: SEARCH_HINT };
  }
  const found = settled ? groups.map((entry) => `${entry.title}: ${entry.options.length}`).join('. ') : '';
  const status = empty?.message ?? found;
  const expanded = open && (options.length > 0 || empty !== null);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const last = options.length - 1;
    const move = (index: number) => {
      event.preventDefault();
      if (!expanded) setOpen(true);
      else if (last >= 0) setActive(index);
    };
    if (event.key === 'ArrowDown') move(current >= last ? 0 : current + 1);
    else if (event.key === 'ArrowUp') move(current <= 0 ? last : current - 1);
    else if (event.key === 'Home' && current >= 0) move(0);
    else if (event.key === 'End' && current >= 0) move(last);
    else if (event.key === 'Enter') {
      const option = options[Math.max(0, current)];
      if (!expanded || !option || (search.isSearching && current < 0)) return;
      event.preventDefault();
      option.choose();
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      if (expanded) finish();
      else if (query) change('');
      else inputRef.current?.blur();
      if (!expanded) setOpen(false);
    }
  };

  return (
    <div
      ref={boxRef}
      className="relative w-full max-w-md"
      onBlur={(event) => {
        if (!boxRef.current?.contains(event.relatedTarget)) finish();
      }}
    >
      <div
        className={cn(
          'surface flex h-11 items-center rounded-control border border-line/25 pl-3 pr-0.5 transition',
          'focus-within:border-accent hover:border-line/45 focus-within:hover:border-accent',
        )}
      >
        <Icon name="search" className="shrink-0 text-muted" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search flights, routes and airports"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded && current >= 0 ? `${listId}-${current}` : undefined}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Search flights, routes, airports"
          value={query}
          onChange={(event) => change(event.target.value)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-ink focus-visible:outline-none placeholder:text-muted max-md:text-base"
        />
        {query ? (
          <IconButton
            icon="close"
            size={18}
            label="Clear search"
            className="h-9 w-9"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              change('');
              inputRef.current?.focus();
            }}
          />
        ) : (
          <kbd aria-hidden="true" className="mr-2 grid h-6 w-6 place-items-center rounded-[4px] border border-line/30 font-sans text-xs text-muted max-md:hidden">
            /
          </kbd>
        )}
      </div>

      <SearchResults
        id={listId}
        shown={expanded}
        groups={groups}
        active={current}
        emptyMessage={empty?.message ?? null}
        emptyHint={empty?.hint ?? null}
        onHover={setActive}
      />
      <p role="status" className="sr-only">{open ? status : ''}</p>
    </div>
  );
}
