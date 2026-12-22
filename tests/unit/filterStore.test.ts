import { beforeEach, describe, expect, it } from 'vitest';
import { Fleet } from '../../src/sim/fleet';
import type { AirlineRow, AirportRow } from '../../src/services/staticData';
import { useCatalogStore } from '../../src/store/catalogStore';
import { activeFilterCount, trafficView, useFilterStore } from '../../src/store/filterStore';
import type { Flight, FlightDetail } from '../../src/types/flight';
import { REGION_LABELS } from '../../src/utils/constants';
import { getRegionForCoordinates } from '../../src/utils/geo';

const FT = 0.3048;

function flight(icao24: string, callsign: string | null, partial: Partial<Flight> = {}): Flight {
  return {
    icao24, callsign, originCountry: '', longitude: -87.9, latitude: 42, baroAltitude: 35_000 * FT,
    velocity: 230, trueTrack: 90, onGround: false, lastContact: 1, ...partial,
  };
}

const track = (from: number, to: number) => [
  { longitude: 0, latitude: 0, altitude: from, timestamp: 0 },
  { longitude: 0, latitude: 0, altitude: to, timestamp: 60 },
];

const flights = new Map([
  flight('aaa001', 'UAL123', { track: track(9000, 9900) }),
  flight('aaa002', 'DAL12', { baroAltitude: 47_000 * FT }),
  flight('aaa003', 'N9ML', { baroAltitude: 2000 * FT, track: track(1200, 600) }),
  flight('aaa004', 'DAL77', { onGround: true, baroAltitude: null, longitude: 2.5, latitude: 49 }),
  flight('aaa005', null, {
    longitude: 55, latitude: 25,
    detail: { flightNumber: 'EK1', originIcao: 'OMDB', destinationIcao: 'EGLL', originCity: 'Dubai', destinationCity: 'London', airline: 'Emirates', aircraftType: 'A388', registration: 'A6-EDA', status: 'active' } as FlightDetail,
  }),
].map((entry) => [entry.icao24, entry]));

const ids = () => useFilterStore.getState().filteredFlights(flights).map((entry) => entry.icao24);
const filter = useFilterStore.getState().setFilter;

describe('filterStore', () => {
  beforeEach(() => {
    useFilterStore.getState().resetFilters();
    useCatalogStore.setState({
      airlines: new Map<string, AirlineRow>([
        ['UAL', ['UAL', 'UA', 'United Airlines', 'UNITED']],
        ['DAL', ['DAL', 'DL', 'Delta Air Lines', 'DELTA']],
      ]),
      airports: new Map<string, AirportRow>([
        ['OMDB', ['OMDB', 'DXB', 'Dubai International', 'Dubai', 'AE', 25.25, 55.36, 62, null]],
        ['EGLL', ['EGLL', 'LHR', 'Heathrow', 'London', 'GB', 51.47, -0.46, 83, null]],
      ]),
    });
  });

  it('shows everything by default, including aircraft above the top of the scale', () => {
    expect(ids()).toHaveLength(5);
    filter({ altitudeRange: [40_000, 45_000] });
    expect(ids()).toEqual(['aaa002']);
    filter({ altitudeRange: [0, 5000] });
    expect(ids()).toEqual(['aaa003', 'aaa004']);
  });

  it('filters by phase, operator and region together', () => {
    filter({ phases: ['climb'] });
    expect(ids()).toEqual(['aaa001']);
    filter({ phases: ['descent', 'ground'] });
    expect(ids()).toEqual(['aaa003', 'aaa004']);
    filter({ airlines: ['DAL'] });
    expect(ids()).toEqual(['aaa004']);
    filter({ regions: ['north-america'] });
    expect(ids()).toEqual([]);
  });

  it.each([
    ['ual123', ['aaa001']],
    ['UA123', ['aaa001']],
    ['delta', ['aaa002', 'aaa004']],
    ['DL', ['aaa002', 'aaa004']],
    ['AAA003', ['aaa003']],
    ['a6-eda', ['aaa005']],
    ['DXB-LHR', ['aaa005']],
    ['lhr to dxb', []],
    ['london', ['aaa005']],
    ['elta', []],
  ])('applies the text %s', (searchQuery, expected) => {
    filter({ searchQuery });
    expect(ids()).toEqual(expected);
  });

  it('counts each group without its own filter', () => {
    filter({ airlines: ['DAL'], phases: ['ground'] });
    const { counts } = trafficView(flights, useFilterStore.getState(), useCatalogStore.getState(), { fleet: null, project: false, time: null });
    expect(counts.operators).toEqual(new Map([['DAL', 1]]));
    expect(counts.phases).toEqual(new Map([['cruise', 1], ['ground', 1]]));
    expect(counts.altitude.reduce((total, count) => total + count, 0)).toBe(1);
  });

  describe('at the clock’s time', () => {
    // Climbs out for ten minutes, then cruises for fifty: at the end of the hour it is level.
    const climber = flight('bbb001', 'DAL1', {
      baroAltitude: 10_000,
      track: [
        { longitude: 0, latitude: 0, altitude: 0, timestamp: 0 },
        { longitude: 1, latitude: 0, altitude: 10_000, timestamp: 600 },
        { longitude: 6, latitude: 0, altitude: 10_000, timestamp: 3600 },
      ],
    });
    const early = flight('bbb002', 'DAL2', { track: track(5000, 5000), lastContact: 60 });
    const map = new Map([climber, early].map((entry) => [entry.icao24, entry]));
    const fleet = new Fleet([...map.values()]);
    const at = (seconds: number | null, project = false) => trafficView(
      map, useFilterStore.getState(), useCatalogStore.getState(), { fleet, project, time: seconds === null ? null : seconds * 1000 },
    );

    it('counts and filters each aircraft as it is then, not as the hour left it', () => {
      expect(at(300).counts.phases).toEqual(new Map([['climb', 1]]));
      expect(at(300).flights[0]).toMatchObject({ icao24: 'bbb001', onGround: false });
      expect(at(300).flights[0].baroAltitude).toBeCloseTo(5000);
      filter({ phases: ['cruise'] });
      expect(at(300).flights).toHaveLength(0);
      expect(at(1800).flights).toHaveLength(1);
    });

    it('leaves out aircraft that are not on the globe then, and says how many there are in all', () => {
      expect(at(30)).toMatchObject({ total: 2, time: 30_000 });
      expect(at(1800)).toMatchObject({ total: 1 });
      expect(at(1800).loaded.size).toBe(2);
      expect(at(1800).find('bbb002')).toBeNull();
      filter({ phases: ['ground'] });
      expect(at(1800).find('bbb001')?.icao24).toBe('bbb001');
    });

    it('does not disturb the frame the globe is drawing', () => {
      const frame = fleet.evaluate(1800, { project: false, horizonS: 3600, tailS: 0 });
      const before = [...frame.position, ...frame.source];
      expect(at(300).counts.altitude).toHaveLength(45);
      expect([...frame.position, ...frame.source]).toEqual(before);
    });

    it('falls back on the last reports while there is no clock', () => {
      expect(at(null)).toMatchObject({ total: 2, time: null });
    });
  });

  it('reuses the last result until something relevant changes', () => {
    const first = useFilterStore.getState().filteredFlights(flights);
    expect(useFilterStore.getState().filteredFlights(flights)).toBe(first);
    filter({ phases: ['climb'] });
    expect(useFilterStore.getState().filteredFlights(flights)).not.toBe(first);
  });

  it('counts groups of filters rather than values', () => {
    expect(activeFilterCount(useFilterStore.getState())).toBe(0);
    filter({ airlines: ['DAL', 'UAL'], altitudeRange: [0, 20_000], searchQuery: 'x' });
    expect(activeFilterCount(useFilterStore.getState())).toBe(3);
  });

  it.each([
    ['Chicago', -87.9, 42, 'North America'], ['Mexico City', -99.1, 19.4, 'North America'], ['Honolulu', -157.9, 21.3, 'North America'],
    ['San Juan', -66, 18.4, 'North America'], ['Bogotá', -74.1, 4.7, 'South America'], ['São Paulo', -46.5, -23.4, 'South America'],
    ['London', -0.5, 51.5, 'Europe'], ['Reykjavík', -22.6, 64, 'Europe'], ['Istanbul', 28.8, 41, 'Europe'], ['Madrid', -3.6, 40.5, 'Europe'],
    ['Casablanca', -7.6, 33.4, 'Africa'], ['Cairo', 31.4, 30.1, 'Africa'], ['Johannesburg', 28.2, -26.1, 'Africa'],
    ['Dubai', 55.4, 25.3, 'Middle East'], ['Tel Aviv', 34.9, 32, 'Middle East'], ['Tehran', 51.2, 35.4, 'Middle East'],
    ['Delhi', 77.1, 28.6, 'Asia'], ['Tokyo', 139.8, 35.6, 'Asia'], ['Jakarta', 106.7, -6.1, 'Asia'],
    ['Sydney', 151.2, -33.9, 'Oceania'], ['Auckland', 174.8, -37, 'Oceania'],
  ])('places %s in one region', (_, longitude, latitude, expected) => {
    const region = getRegionForCoordinates(longitude, latitude);
    expect(region && REGION_LABELS[region]).toBe(expected);
  });

  it('leaves mid-ocean traffic outside every region', () => {
    expect(getRegionForCoordinates(-35, 30)).toBeNull();
  });
});
