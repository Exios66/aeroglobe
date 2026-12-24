import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlightPoller } from '../../src/services/flightPoller';
import type { AircraftState } from '../../src/types/flight';
import { staticDataFixtures, stubStaticDataFetch } from '../helpers/staticData';

const poller = vi.hoisted(() => ({ constructor: vi.fn(), start: vi.fn(), stop: vi.fn() }));
vi.mock('../../src/services/flightPoller', () => ({
  FlightPoller: poller.constructor,
}));

const flight: AircraftState = {
  icao24: 'abc123', callsign: 'UAL1', originCountry: 'US', longitude: 0, latitude: 0,
  baroAltitude: 1000, velocity: 100, trueTrack: 90, onGround: false, lastContact: 100,
};

const API = 'https://api.example.test';

/** Loads the hook afresh: whether it polls is decided once, when its module is evaluated. */
async function loadHook(apiBase = '') {
  vi.stubEnv('VITE_API_BASE_URL', apiBase);
  const { useFlightStore, useUiStore } = await import('../../src/store');
  const { useFlightData } = await import('../../src/hooks/useFlightData');
  return { useFlightData, useFlightStore, useUiStore };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  poller.constructor.mockImplementation(function () {
    return { start: poller.start, stop: poller.stop };
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('useFlightData polling gate', () => {
  it('loads the newest static hour chunk when no API is configured', async () => {
    stubStaticDataFetch();
    const { useFlightData, useFlightStore } = await loadHook();
    const { result } = renderHook(useFlightData);
    await waitFor(() => expect(useFlightStore.getState().flights.size).toBe(1));
    expect(result.current.source).toBe('snapshot');
    expect(useFlightStore.getState().lastUpdated?.getTime()).toBe((1791763200 + 60) * 1000);
    const loaded = useFlightStore.getState().flights.get('abc123');
    expect(loaded?.detail).toMatchObject({ airline: 'United Airlines', originIata: 'ORD' });
    expect(loaded).toMatchObject({ callsign: 'UAL1', latitude: 40.6, longitude: -73.7, baroAltitude: 10000 / 3.28084, trueTrack: 80 });
    expect(poller.constructor).not.toHaveBeenCalled();
  });

  it('reports a load error without throwing when the static catalog is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    const { useFlightData } = await loadHook();
    const { result } = renderHook(useFlightData);
    await waitFor(() => expect(result.current.error).toMatch(/catalog\.json request failed/));
    expect(result.current).toMatchObject({ isLoading: false, source: 'static' });
    expect(poller.constructor).not.toHaveBeenCalled();
  });

  it('never shows new traffic under the source it replaces', async () => {
    stubStaticDataFetch();
    const seen: string[] = [];
    vi.resetModules();
    const { useFlightData } = await import('../../src/hooks/useFlightData');
    // Outside act, as in a browser, where store and state updates may be rendered apart.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    const root = createRoot(document.createElement('div'));
    function Probe() {
      const { flights, source } = useFlightData();
      useLayoutEffect(() => { seen.push(`${flights.length} ${source}`); });
      return null;
    }
    root.render(<Probe />);
    await vi.waitFor(() => expect(seen).toContain('1 snapshot'));
    expect(seen).not.toContain('1 static');
    root.unmount();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  });

  it('leaves the update time unknown when the static hour contains no aircraft', async () => {
    const fixtures = staticDataFixtures();
    fixtures.chunk.a = [];
    fixtures.catalog.days[0].hours[0].aircraft = 0;
    stubStaticDataFetch(fixtures);
    const { useFlightData } = await loadHook();
    const { result } = renderHook(useFlightData);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current).toMatchObject({ flights: [], lastUpdated: null, source: 'snapshot', error: null });
  });

  it('keeps existing store data while the static fetch is in flight', async () => {
    stubStaticDataFetch();
    const { useFlightData, useFlightStore } = await loadHook();
    useFlightStore.getState().setFlights([flight]);
    const { result } = renderHook(useFlightData);
    expect(result.current.flights).toEqual([flight]);
    expect(result.current.flightsMap).toBe(useFlightStore.getState().flights);
  });

  it('starts and stops exactly one poller when an API is configured', async () => {
    const { useFlightData, useUiStore } = await loadHook(API);
    const { result, rerender, unmount } = renderHook(useFlightData);
    expect(result.current.isLoading).toBe(true);
    expect(poller.constructor).toHaveBeenCalledTimes(1);
    expect(poller.start).toHaveBeenCalledTimes(1);
    act(() => useUiStore.getState().setPlaybackTime(new Date('2026-10-12T03:00:00Z')));
    rerender();
    expect(poller.constructor).toHaveBeenCalledTimes(1);
    unmount();
    expect(poller.stop).toHaveBeenCalledTimes(1);
  });

  it('runs live traffic at real speed, already playing', async () => {
    const { useFlightData, useUiStore } = await loadHook(API);
    expect(useUiStore.getState()).toMatchObject({ playbackSpeed: 60, playbackPlaying: false });
    renderHook(useFlightData);
    expect(useUiStore.getState()).toMatchObject({ playbackSpeed: 1, playbackPlaying: true });
  });

  describe('after a jump to the past', () => {
    const response = { flights: [flight], source: 'opensky' as const, stale: false, fetchedAt: '2026-10-12T00:00:00Z' };
    async function live() {
      const { useFlightData, useUiStore } = await loadHook(API);
      const { result } = renderHook(useFlightData);
      const recordedEnd = Date.now() - 180_000;
      act(() => useUiStore.setState({ timeWindow: { start: recordedEnd - 600_000, recordedEnd, end: recordedEnd } }));
      return { result, recordedEnd, ui: useUiStore, poll: poller.constructor.mock.calls[0][0] as ConstructorParameters<typeof FlightPoller>[0] };
    }

    it('stops polling, and drops an answer already on its way', async () => {
      const { result, recordedEnd, ui, poll } = await live();
      act(() => ui.getState().setPlaybackTime(new Date(recordedEnd - 300_000)));
      expect(poll.isPaused?.()).toBe(false); // The clock reported its own progress: nobody asked for the past.
      act(() => ui.getState().seek(recordedEnd - 300_000));
      expect(poll.isPaused?.()).toBe(true);
      act(() => poll.onData(response));
      expect(result.current.flights).toEqual([]);
    });

    it.each([
      ['the user returns to the end', (ui: typeof import('../../src/store').useUiStore, end: number) => ui.getState().seek(end)],
      ['the clock runs to the end', (ui: typeof import('../../src/store').useUiStore, end: number) => ui.getState().setPlaybackTime(new Date(end))],
    ])('goes on live once %s, however old that end has become', async (_, comeBack) => {
      const { result, recordedEnd, ui, poll } = await live();
      act(() => ui.getState().seek(recordedEnd - 300_000));
      act(() => comeBack(ui, recordedEnd));
      expect(poll.isPaused?.()).toBe(false);
      act(() => poll.onData(response));
      expect(result.current.flights).toEqual([flight]);
      expect(ui.getState().seekRequest?.past).toBe(false);
      expect(Date.now() - ui.getState().playbackTime!.getTime()).toBeLessThan(10_000);
    });
  });

  it('stays live after a jump to the present, however long ago that was', async () => {
    const { useFlightData, useUiStore } = await loadHook(API);
    renderHook(useFlightData);
    const callbacks = poller.constructor.mock.calls[0][0] as ConstructorParameters<typeof FlightPoller>[0];
    const now = Date.now();
    act(() => useUiStore.getState().seek(now - 5_000));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 600_000);
    expect(callbacks.isPaused?.()).toBe(false);
    clock.mockRestore();
  });

  it('updates data and clears a prior error when an enabled poller recovers', async () => {
    const { useFlightData } = await loadHook(API);
    const { result } = renderHook(useFlightData);
    const callbacks = poller.constructor.mock.calls[0][0] as ConstructorParameters<typeof FlightPoller>[0];
    act(() => callbacks.onError?.(new Error('offline')));
    expect(result.current).toMatchObject({ error: 'offline', isLoading: false });
    act(() => callbacks.onData({ flights: [flight], source: 'mock', stale: true, fetchedAt: '2026-10-12T00:00:00Z' }));
    expect(result.current).toMatchObject({ flights: [flight], source: 'mock', stale: true, error: null, isLoading: false });
  });
});

describe('the clock after recorded data loads', () => {
  /** Renders the hook with the store prepared, and waits for the hour to load. */
  async function load(prepare: (ui: typeof import('../../src/store').useUiStore) => void = () => undefined) {
    stubStaticDataFetch();
    const { useFlightData, useUiStore } = await loadHook();
    prepare(useUiStore);
    renderHook(useFlightData);
    await waitFor(() => expect(useUiStore.getState().loadedHour).toBe(0));
    return useUiStore.getState();
  }

  it('plays from a time the globe chooses', async () => {
    const ui = await load();
    expect(ui).toMatchObject({ playbackPlaying: true, playbackTime: null, seekRequest: null, playbackSpeed: 60 });
  });

  it('waits to be played when reduced motion is on', async () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('reduce') })));
    expect(await load()).toMatchObject({ playbackPlaying: false, playbackTime: null });
  });

  it('starts at the top of an hour the visitor picked, and stays paused', async () => {
    const start = Date.parse('2026-10-12T00:00:00Z');
    const ui = await load((store) => store.getState().setSelectedHour(0));
    expect(ui).toMatchObject({ seekRequest: { time: start }, playbackTime: new Date(start), playbackPlaying: false });
  });

  it.each([true, false])('jumps to a flight that was waiting for this hour, once, with playing=%s', async (playing) => {
    const time = new Date('2026-10-12T00:20:00Z');
    const ui = await load((store) => {
      store.getState().setPendingSeek({ time, playing });
      store.getState().setSelectedHour(0);
    });
    expect(ui).toMatchObject({ seekRequest: { time: time.getTime() }, playbackTime: time, playbackPlaying: playing, pendingSeek: null });
  });

  it('describes the day for the timeline', async () => {
    const ui = await load();
    expect(ui.dataDays).toEqual([{ date: '2026-10-12', source: 'opensky', attribution: 'test' }]);
    expect(ui.dayHours).toEqual([1, ...Array.from({ length: 23 }, () => 0)]);
  });
});
