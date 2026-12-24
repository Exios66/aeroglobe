import { useFilterStore } from '../../src/store/filterStore';
import { clearStaticDataCache, fetchChunkStates, fetchFlightsIndex } from '../../src/services/staticData';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFlightDetail, dataBaseUrl, hourCounts, latestHour, loadLatestStates, selectHour, type AirportRow, type AirlineRow } from '../../src/services/staticData';
import { flightsFile, hourFile, staticDataFixtures, stubStaticDataFetch } from '../helpers/staticData';

afterEach(() => {
  vi.unstubAllGlobals();
  clearStaticDataCache();
});

const airports = new Map<string, AirportRow>([
  ['KORD', ['KORD', 'ORD', "Chicago O'Hare", 'Chicago', 'US', 41.98, -87.9, 672, null]],
  ['KDEN', ['KDEN', 'DEN', 'Denver International', 'Denver', 'US', 39.86, -104.67, 5433, null]],
]);
const airlines = new Map<string, AirlineRow>([['UAL', ['UAL', 'UA', 'United Airlines', 'UNITED']]]);

describe('dataBaseUrl', () => {
  it('defaults to data/ under the app base and normalises an explicit URL', () => {
    expect(dataBaseUrl({ BASE_URL: '/aeroglobe/' })).toBe('/aeroglobe/data/');
    expect(dataBaseUrl({ BASE_URL: '/', VITE_DATA_BASE_URL: 'https://data.example.test/out' })).toBe(
      'https://data.example.test/out/',
    );
    expect(dataBaseUrl({ BASE_URL: '/', VITE_DATA_BASE_URL: 'https://data.example.test/out/' })).toBe(
      'https://data.example.test/out/',
    );
  });
});

describe('buildFlightDetail', () => {
  const { flights } = staticDataFixtures();
  const record = flights.flights[0];

  it('resolves airport cities, coordinates, airline, and route from the reference rows', () => {
    const detail = buildFlightDetail(record, airports, airlines);
    expect(detail).toMatchObject({
      flightNumber: 'UAL1',
      airline: 'United Airlines',
      airlineIata: 'UA',
      originIata: 'ORD',
      originCity: 'Chicago',
      destinationIata: 'DEN',
      destinationCity: 'Denver',
    });
    expect(detail.originCoordinates).toEqual([-87.9, 41.98]);
    expect(detail.routeCoordinates).toHaveLength(2);
  });

  it('leaves unknown airports and airlines empty rather than inventing a placeholder', () => {
    const detail = buildFlightDetail(
      { ...record, dep: { ...record.dep, ap: null }, arr: { ...record.arr, ap: null }, al: null },
      new Map(),
      new Map(),
    );
    expect(detail).toMatchObject({ originIata: '', originCity: '', airline: '' });
    expect(detail.routeCoordinates).toEqual([]);
  });

  it('does not turn a short recording beside an airport into a route', () => {
    const passing = { ...record, km: 1, dep: { ...record.dep, ap: 'KDEN' }, arr: { ...record.arr, ap: 'KDEN' } };
    const detail = buildFlightDetail(passing, airports, airlines);
    expect(detail).toMatchObject({ originIata: '', destinationIata: '', nearAirport: { icao: 'KDEN', iata: 'DEN' } });
    expect(detail.originCoordinates).toBeUndefined();
    expect(detail.routeCoordinates).toEqual([]);
  });

  it('keeps an explicit transport in the detail even without reference rows', () => {
    const detail = buildFlightDetail({ ...record, ty: 'B738', r: 'N12345' }, airports, airlines);
    expect(detail).toMatchObject({ aircraftType: 'B738', registration: 'N12345' });
  });

  it('threads the airport time zones into the detail for local-time display', () => {
    const airportsWithTz = new Map<string, AirportRow>([
      ['KORD', ['KORD', 'ORD', "Chicago O'Hare", 'Chicago', 'US', 41.98, -87.9, 672, 'America/Chicago']],
      ['KDEN', ['KDEN', 'DEN', 'Denver International', 'Denver', 'US', 39.86, -104.67, 5433, 'America/Denver']],
    ]);
    const detail = buildFlightDetail(record, airportsWithTz, airlines);
    expect(detail.originTz).toBe('America/Chicago');
    expect(detail.destinationTz).toBe('America/Denver');
  });

  it('leaves the time zones unset when the airports are unknown', () => {
    const detail = buildFlightDetail(record, new Map(), airlines);
    expect(detail.originTz).toBeUndefined();
    expect(detail.destinationTz).toBeUndefined();
  });
});

describe('loadLatestStates', () => {
  it('deduplicates concurrent loads and reuses bounded cached files on revisits', async () => {
    stubStaticDataFetch();
    const [first, second] = await Promise.all([loadLatestStates('/data/'), loadLatestStates('/data/')]);
    expect(first.states).toEqual(second.states);
    expect(fetch).toHaveBeenCalledTimes(5);
    await loadLatestStates('/data/', first.day.date);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('keeps decoded observed tracks and their meter-based altitudes', async () => {
    const fixtures = staticDataFixtures();
    const t = fixtures.chunk.t0;
    fixtures.chunk.a[0].points = [
      { t, lat: 40, lon: -74, altFt: 30000, gsKt: 400, trk: 90 },
      { t: t + 30, lat: 40.1, lon: -73.9, altFt: 35000, gsKt: 400, trk: 90 },
    ];
    stubStaticDataFetch(fixtures);
    const { states } = await loadLatestStates('/data/');
    expect(states[0].track).toHaveLength(2);
    expect(states[0].track?.[0]).toMatchObject({ longitude: -74, latitude: 40, timestamp: t });
    expect(states[0].track?.[1].altitude).toBeCloseTo(10668, 1);
  });

  it('loads the populated snapshot hour instead of requesting empty hour 23', async () => {
    const { catalog, chunk, flights, airports, airlines } = staticDataFixtures();
    const populated = catalog.days[0].hours[0];
    catalog.days[0].hours = Array.from({ length: 24 }, (_, h) => h === 0 ? populated : {
      h, file: `tracks/2026-10-12/${String(h).padStart(2, '0')}.json`, bytes: 10, aircraft: 0,
    });
    const bodies: Record<string, unknown> = {
      '/data/catalog.json': catalog,
      '/data/tracks/2026-10-12/00.json': hourFile(chunk),
      '/data/flights/2026-10-12.json': flightsFile(flights),
      '/data/ref/airports.json': airports,
      '/data/ref/airlines.json': airlines,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const body = bodies[String(input)];
      return body === undefined ? new Response('not found', { status: 404 }) : Response.json(body);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { states } = await loadLatestStates('/data/');
    expect(states).toHaveLength(1);
    expect(states[0].icao24).toBe('abc123');
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/data/tracks/2026-10-12/00.json');
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('/data/tracks/2026-10-12/23.json');
  });

  it('joins the newest chunk with the flights index and returns the day', async () => {
    stubStaticDataFetch();
    const { states, day, flights } = await loadLatestStates('/data/');
    expect(day.date).toBe('2026-10-12');
    expect(flights).toBe(1);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ icao24: 'abc123', callsign: 'UAL1' });
    expect(states[0].detail).toMatchObject({ originIata: 'ORD', destinationIata: 'DEN', airline: 'United Airlines' });
  });

  it('joins the legs an airframe flew in one hour and describes the one it ended on', async () => {
    const fixtures = staticDataFixtures();
    const { chunk, flights } = fixtures;
    const t = chunk.t0;
    const at = (offset: number, lon: number, altFt: number | null) => ({ t: t + offset, lat: 40, lon, altFt, gsKt: 200, trk: 90 });
    const [first] = chunk.a;
    chunk.a = [
      { ...first, f: null, cs: null, points: [at(600, -73, null), at(1200, -73, null)] },
      { ...first, f: '2026-10-12/abc123/1', cs: 'ONE', points: [at(0, -74, 9000), at(600, -73, 100)] },
      { ...first, f: '2026-10-12/abc123/2', cs: 'TWO', points: [at(1200, -73, 100), at(3000, -70, 9000)] },
    ];
    const [record] = flights.flights;
    flights.flights = [
      { ...record, id: '2026-10-12/abc123/1', cs: 'ONE' },
      { ...record, id: '2026-10-12/abc123/2', cs: 'TWO' },
      { ...record, id: '2026-10-12/abc123/3', cs: 'THREE' },
    ];
    stubStaticDataFetch(fixtures);
    const { states } = await loadLatestStates('/data/');
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ callsign: 'TWO', onGround: false, detail: { recordId: '2026-10-12/abc123/2' } });
    expect(states[0].track?.map((point) => point.timestamp - t)).toEqual([0, 600, 1200, 3000]);
  });

  it('describes an aircraft that stood all hour by the leg that brought it, whatever was loaded before', async () => {
    const fixtures = staticDataFixtures();
    const { chunk, flights } = fixtures;
    const t = chunk.t0;
    const parked = (offset: number) => ({ t: t + offset, lat: 40, lon: -73, altFt: null, gsKt: 0, trk: 90 });
    const [entry] = chunk.a;
    // The pipeline names a parked aircraft by the leg it leaves on.
    const standing = { ...entry, f: null, cs: 'NEXT', points: [parked(0), parked(3000)] };
    chunk.a = [standing, { ...standing, id: 'def456' }];
    const [record] = flights.flights;
    const leg = (icao24: string, n: number, cs: string, departed: number) => (
      { ...record, icao24, id: `2026-10-12/${icao24}/${n}`, cs, dep: { ...record.dep, t: t + departed } }
    );
    flights.flights = [
      leg('abc123', 3, 'NEXT', 5000), leg('abc123', 2, 'LAST', -7000), leg('abc123', 1, 'FIRST', -20_000),
      leg('def456', 2, 'LATER', 9000), leg('def456', 1, 'NEXT', 5000),
    ];
    stubStaticDataFetch(fixtures);
    const { states } = await loadLatestStates('/data/');
    expect(states.map(({ callsign, detail }) => [callsign, detail?.flightNumber, detail?.recordId])).toEqual([
      ['LAST', 'LAST', '2026-10-12/abc123/2'], ['NEXT', 'NEXT', '2026-10-12/def456/1'],
    ]);
  });

  it('opens a whole day on its busiest hour, and a snapshot on its latest', () => {
    const { catalog } = staticDataFixtures();
    const hours = [3, 40, 7].map((aircraft, h) => ({ h, file: `${h}.json`, bytes: 1, aircraft }));
    for (const source of ['simulated', 'adsblol']) expect(selectHour({ ...catalog.days[0], source, hours }, null)?.h).toBe(1);
    expect(selectHour({ ...catalog.days[0], source: 'opensky', hours }, null)?.h).toBe(2);
  });

  it('keeps aircraft without an index entry and tolerates missing reference files', async () => {
    const { catalog, chunk, flights } = staticDataFixtures();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('catalog.json')) return new Response(JSON.stringify(catalog), { status: 200 });
        if (url.endsWith('tracks/2026-10-12/00.json')) return new Response(JSON.stringify(hourFile(chunk)), { status: 200 });
        if (url.endsWith('flights/2026-10-12.json')) return new Response(JSON.stringify(flightsFile({ flights: [] })), { status: 200 });
        return new Response('nope', { status: 404 });
      }),
    );
    expect(flights.flights).toHaveLength(1);
    const { states } = await loadLatestStates('/data/');
    expect(states[0].detail).toBeUndefined();
  });

  it('decodes the flights index once, however often the hour changes', async () => {
    stubStaticDataFetch();
    const load = () => fetchFlightsIndex('/data/', 'flights/2026-10-12.json', 'r');
    expect(await load()).toBe(await load());
  });

  it('asks for the positions without waiting for the flights index', async () => {
    stubStaticDataFetch();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let releaseIndex!: () => void;
    const held = new Promise<void>((resolve) => { releaseIndex = resolve; });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes('/flights/')) await held;
      return answer(input, init);
    });
    const load = loadLatestStates('/data/');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('/data/tracks/2026-10-12/00.json', expect.anything()));
    releaseIndex();
    expect((await load).states).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('refuses a catalog in a format it does not know', async () => {
    const fixtures = staticDataFixtures();
    fixtures.catalog.schemaVersion = 1;
    stubStaticDataFetch(fixtures);
    await expect(loadLatestStates('/data/')).rejects.toThrow('catalog.json has format version 1, but this page reads version 2');
  });

  it('throws when the catalog has no days', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ schemaVersion: 2, generatedAt: '', days: [] }), { status: 200 })),
    );
    await expect(loadLatestStates('/data/')).rejects.toThrow(/no hours to load/);
  });

  it('falls back to another populated hour when the requested hour chunk cannot be loaded', async () => {
    const { catalog, chunk, flights, airports, airlines } = staticDataFixtures();
    // Hour 22 is populated in the catalog; make hour 22's file unloadable and give hour 20 data.
    catalog.days[0].hours = [
      { h: 22, file: 'tracks/2026-10-12/22.json', bytes: 100, aircraft: 2 },
      { h: 20, file: 'tracks/2026-10-12/20.json', bytes: 100, aircraft: 1 },
    ];
    stubStaticDataFetch({ catalog, flights, airports, airlines, chunk });
    const originalFetch = fetch;

    let chunkCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/tracks/2026-10-12/22.json')) {
        return new Response('chunk gone', { status: 404 });
      }
      if (url.endsWith('.json')) {
        const body = await (async () => {
          if (url.endsWith('20.json')) return hourFile(chunk);
          if (url.endsWith('flights/2026-10-12.json')) return flightsFile(flights);
          if (url.endsWith('airports.json')) return airports;
          if (url.endsWith('airlines.json')) return airlines;
          return catalog;
        })();
        chunkCalls += Number(url.endsWith('20.json'));
        return Response.json(body);
      }
      return originalFetch(input);
    });
    vi.stubGlobal('fetch', fetchMock);
    clearStaticDataCache();

    const { hour, states, unavailableHours } = await loadLatestStates('/data/', null, 22);
    expect(hour.h).toBe(20);
    expect(states).toHaveLength(1);
    expect(unavailableHours).toEqual([22]);
    expect(chunkCalls).toBe(1);
  });

  it('tries the hours nearest the one that failed first', async () => {
    const fixtures = staticDataFixtures();
    const hour = (h: number, file: string) => ({ h, file, bytes: 100, aircraft: 1 });
    fixtures.catalog.days[0].hours = [
      hour(4, 'gone/04.json'), hour(5, 'gone/05.json'), hour(6, 'tracks/2026-10-12/00.json'), hour(23, 'tracks/2026-10-12/00.json'),
    ];
    stubStaticDataFetch(fixtures);
    clearStaticDataCache();
    const { hour: loaded, unavailableHours } = await loadLatestStates('/data/', null, 5);
    expect(loaded.h).toBe(6);
    expect(unavailableHours).toEqual([5]);
  });

  it.each([{ x: 1 }, null, 'text'])('loads the aircraft when the optional files hold %j', async (damaged) => {
    stubStaticDataFetch({ ...staticDataFixtures(), airports: damaged, airlines: damaged, flights: damaged } as never);
    clearStaticDataCache();
    const { states, records, airports, airlines } = await loadLatestStates('/data/');
    expect(states).toHaveLength(1);
    expect([records.length, airports.size, airlines.size]).toEqual([0, 0, 0]);
  });

  it('throws when every hour chunk fails and reports the load as unrecoverable', async () => {
    stubStaticDataFetch();
    const originalFetch = fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url.includes('/tracks/') ? new Response('chunk gone', { status: 500 }) : originalFetch(input);
    }));
    clearStaticDataCache();
    await expect(loadLatestStates('/data/')).rejects.toThrow(/no hour chunks could be loaded/);
  });
});

describe('hour selection', () => {
  const hr = (h: number, aircraft: number) => ({ h, file: `tracks/d/${h}.json`, bytes: 1, aircraft });
  const day = (hours: ReturnType<typeof hr>[]) => ({ date: 'd', source: 's', attribution: 'a', featured: false, hours, flightsFile: 'f' });

  it('fills a 24-hour count list and keeps a requested populated hour', () => {
    expect(hourCounts([hr(0, 4), hr(14, 9)])[0]).toBe(4);
    expect(hourCounts([hr(0, 4), hr(14, 9)])[14]).toBe(9);
    expect(hourCounts([hr(0, 4)])).toHaveLength(24);
    expect(selectHour(day([hr(0, 4), hr(22, 8)]), 0)?.h).toBe(0);
    expect(selectHour(day([hr(0, 4), hr(22, 8)]), 3)?.h).toBe(22);
    expect(selectHour(day([hr(0, 4), hr(22, 0)]), 22)?.h).toBe(0);
  });
});

describe('latestHour', () => {
  const hr = (h: number, aircraft: number) => ({ h, file: `tracks/d/${h}.json`, bytes: 1, aircraft });
  const day = (hours: ReturnType<typeof hr>[]) => ({ date: 'd', source: 's', attribution: 'a', featured: false, hours, flightsFile: 'f' });

  it('prefers the latest hour that has aircraft', () => {
    expect(latestHour(day([hr(14, 5), hr(22, 3), hr(23, 0)]))?.h).toBe(22);
    expect(latestHour(day([hr(23, 0), hr(14, 5)]))?.h).toBe(14);
  });
  it('falls back to the greatest hour when all are empty', () => {
    expect(latestHour(day([hr(3, 0), hr(9, 0)]))?.h).toBe(9);
  });
  it('is null for no hours', () => {
    expect(latestHour(day([]))).toBeNull();
  });
  it('keeps hour zero when it is the only populated hour', () => {
    const first = hr(0, 1);
    expect(latestHour(day([hr(23, 0), first, hr(12, 0)]))).toBe(first);
  });
  it('selects by hour index rather than aircraft count or array position', () => {
    const newest = hr(22, 1);
    const hours = [hr(23, 0), newest, hr(4, 100)];
    const before = structuredClone(hours);
    expect(latestHour(day(hours))).toBe(newest);
    expect(hours).toEqual(before);
  });
  it('finds the fallback hour in a descending array of empty hours', () => {
    const newest = hr(23, 0);
    expect(latestHour(day([newest, hr(12, 0), hr(0, 0)]))).toBe(newest);
  });
});

// A cruise altitude encoded in feet must survive the app's default meter-based filter.
describe('snapshot altitude units', () => {
  it('renders cruise traffic and preserves ground altitude', async () => {
    const { chunk } = staticDataFixtures();
    chunk.a[0].points = [{ t: chunk.t0, lat: 40, lon: -74, altFt: 35000, gsKt: 400, trk: 90 }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(hourFile(chunk))));
    const states = await fetchChunkStates('/data/', 'hour.json');
    expect(states[0].baroAltitude).toBeCloseTo(10668, 1);
    useFilterStore.getState().resetFilters();
    expect(useFilterStore.getState().filteredFlights(new Map(states.map(s => [s.icao24, s])))).toHaveLength(1);
    chunk.a[0].points = [{ t: chunk.t0, lat: 40, lon: -74, altFt: null, gsKt: 0, trk: 0 }];
    clearStaticDataCache();
    expect((await fetchChunkStates('/data/', 'hour.json'))[0]).toMatchObject({ baroAltitude: null, onGround: true });
  });
});
