import { useState } from 'react';
import { useTraffic } from '../../hooks/useTraffic';
import { noCounts, type TrafficCounts } from '../../search/traffic';
import { PHASE_LABELS, type FlightPhase } from '../../sim/phase';
import { useCatalogStore, useFilterStore, useSettingsStore, useUiStore } from '../../store';
import { activeFilterCount } from '../../store/filterStore';
import { ALTITUDE_MAX_FT } from '../../theme/altitude';
import type { RegionCode } from '../../types/filters';
import { DEFAULT_ALTITUDE_RANGE, REGION_LABELS, STATUS_OPTIONS } from '../../utils/constants';
import { formatFlightCount } from '../../utils/format';
import { Button } from '../ui/Button';
import { Drawer, focusDrawerHeading } from '../ui/Drawer';
import { Icon } from '../ui/Icon';
import { AltitudeFilter, describeAltitudeRange } from './AltitudeFilter';
import { FacetList } from './FacetList';
import { OperatorFilter } from './OperatorFilter';

const PHASES: FlightPhase[] = ['climb', 'cruise', 'descent', 'ground'];
const MAX_TYPES = 12;
/** By then projected aircraft that were climbing or descending have mostly levelled off. */
const LEVEL_AFTER_MS = 5 * 60_000;

const without = <T,>(items: T[], item: T) => items.filter((other) => other !== item);
const sum = (counts: Map<unknown, number>) => Array.from(counts.values()).reduce((total, count) => total + count, 0);

/**
 * The counts, brought up to date only while the drawer is open: counting 12,000 aircraft takes about
 * 15 ms, once a second. A closed drawer keeps its last numbers, which are seen as it slides away.
 */
function useCountsWhileOpen(traffic: { readonly counts: TrafficCounts }): TrafficCounts {
  const open = useUiStore((state) => state.drawer === 'filters');
  const [kept, setKept] = useState(noCounts);
  const counts = open ? traffic.counts : kept;
  if (counts !== kept) setKept(counts);
  return counts;
}

/** The Filters drawer. Every number is the aircraft a choice would leave on the globe. */
export function FilterPanel() {
  const filters = useFilterStore();
  const { setFilter, resetFilters } = filters;
  const airlines = useCatalogStore((state) => state.airlines);
  const units = useSettingsStore((state) => state.settings.units);
  const traffic = useTraffic();
  const { flights, total } = traffic;
  const counts = useCountsWhileOpen(traffic);
  const levelledOff = useUiStore(({ playbackTime, timeWindow }) =>
    playbackTime !== null && timeWindow !== null && playbackTime.getTime() - timeWindow.recordedEnd > LEVEL_AFTER_MS);
  const active = activeFilterCount(filters);

  const [low, high] = filters.altitudeRange;
  const chips = [
    ...(filters.searchQuery.trim()
      ? [{ key: 'text', label: `“${filters.searchQuery.trim()}”`, clear: () => setFilter({ searchQuery: '' }) }]
      : []),
    ...(low > 0 || high < ALTITUDE_MAX_FT
      ? [{ key: 'altitude', label: describeAltitudeRange(filters.altitudeRange, units), clear: () => setFilter({ altitudeRange: DEFAULT_ALTITUDE_RANGE }) }]
      : []),
    ...filters.phases.map((phase) => ({
      key: phase, label: PHASE_LABELS[phase], clear: () => setFilter({ phases: without(filters.phases, phase) }),
    })),
    ...filters.regions.map((region) => ({
      key: region, label: REGION_LABELS[region], clear: () => setFilter({ regions: without(filters.regions, region) }),
    })),
    ...filters.airlines.map((code) => ({
      key: code, label: airlines.get(code)?.[2] ?? code, clear: () => setFilter({ airlines: without(filters.airlines, code) }),
    })),
    ...filters.aircraftTypes.map((type) => ({
      key: type, label: type, clear: () => setFilter({ aircraftTypes: without(filters.aircraftTypes, type) }),
    })),
    ...filters.statuses.map((status) => ({
      key: status,
      label: STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status,
      clear: () => setFilter({ statuses: without(filters.statuses, status) }),
    })),
  ];

  // Everything a group could count: aircraft that pass all the other groups.
  const everyPhase = sum(counts.phases);
  const outsideRegions = filters.regions.length ? 0 : everyPhase - sum(counts.regions);
  const withoutOperator = filters.airlines.length ? 0 : everyPhase - sum(counts.operators);
  const types = [...new Set([...counts.types.keys(), ...filters.aircraftTypes])]
    .map((type) => ({ value: type, label: type, count: counts.types.get(type) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  // Recorded days mark every flight as in progress; one value is not a choice.
  const showStatus = counts.statuses.size > 1 || filters.statuses.length > 0;

  return (
    <Drawer
      id="filters"
      title="Filters"
      summary={active
        ? `${flights.length.toLocaleString('en-US')} of ${formatFlightCount(total)} shown`
        : `All ${formatFlightCount(total)} shown`}
    >
      {chips.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-1.5">
          {chips.map(({ key, label, clear }) => (
            <button
              key={key}
              type="button"
              aria-label={`Remove filter: ${label}`}
              onClick={() => {
                clear();
                focusDrawerHeading('filters');
              }}
              className="flex min-h-8 max-w-full items-center gap-1 rounded-control bg-accent/15 pl-2.5 pr-1.5 text-[0.8125rem] transition hover:bg-accent/25"
            >
              <span className="truncate">{label}</span>
              <Icon name="close" size={14} className="shrink-0" />
            </button>
          ))}
          <Button variant="plain" className="min-h-8 px-2 text-ink underline decoration-line/40 underline-offset-4" onClick={() => {
            resetFilters();
            focusDrawerHeading('filters');
          }}>
            Clear all
          </Button>
        </div>
      )}

      <AltitudeFilter
        range={filters.altitudeRange}
        counts={counts.altitude}
        onChange={(altitudeRange) => setFilter({ altitudeRange })}
      />
      <FacetList
        title="Flight phase"
        options={PHASES.map((phase) => ({ value: phase, label: PHASE_LABELS[phase], count: counts.phases.get(phase) ?? 0 }))}
        selected={filters.phases}
        onChange={(phases) => setFilter({ phases })}
        note={levelledOff && 'Projected aircraft level off, so few are climbing or descending.'}
      />
      <FacetList
        title="Region"
        options={(Object.keys(REGION_LABELS) as RegionCode[])
          .map((region) => ({ value: region, label: REGION_LABELS[region], count: counts.regions.get(region) ?? 0 }))}
        selected={filters.regions}
        onChange={(regions) => setFilter({ regions })}
        note={outsideRegions > 0 && `${outsideRegions.toLocaleString('en-US')} aircraft are over open ocean, outside every region.`}
      />
      <OperatorFilter
        counts={counts.operators}
        airlines={airlines}
        selected={filters.airlines}
        onChange={(codes) => setFilter({ airlines: codes })}
        withoutOperator={withoutOperator}
      />
      {types.length > 0 && (
        <FacetList
          title="Aircraft type"
          options={types.slice(0, MAX_TYPES)}
          selected={filters.aircraftTypes}
          onChange={(aircraftTypes) => setFilter({ aircraftTypes })}
        />
      )}
      {showStatus && (
        <FacetList
          title="Status"
          options={STATUS_OPTIONS
            .map(({ value, label }) => ({ value, label, count: counts.statuses.get(value) ?? 0 }))
            .filter(({ value, count }) => count > 0 || filters.statuses.includes(value))}
          selected={filters.statuses}
          onChange={(statuses) => setFilter({ statuses })}
        />
      )}
    </Drawer>
  );
}
