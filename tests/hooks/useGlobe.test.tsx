import { act, cleanup, renderHook } from '@testing-library/react';
import { JulianDate, type Viewer } from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGlobeApi } from '../../src/globe/globeApi';
import { useGlobe } from '../../src/hooks/useGlobe';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../../src/store';
import type { Flight } from '../../src/types/flight';

const parts = vi.hoisted(() => {
  const part = (...methods: string[]) => Object.fromEntries([...methods, 'destroy'].map((name) => [name, vi.fn()]));
  return {
    environment: part('update'),
    quality: part('setMode'),
    airports: part('setAirports', 'setShown', 'setTheme'),
    zones: part('show', 'setTheme'),
    logbook: part('show', 'setTheme'),
    selection: part('show'),
    fleet: part('setFleet', 'setVisible', 'setSelected', 'setHovered', 'setStyle', 'update', 'pick'),
    director: part('flyTo', 'flyToFlight', 'setReducedMotion', 'setAutoRotate', 'setFollow', 'update', 'home', 'viewRoute'),
    inputs: new Map<number, (event: unknown) => void>(),
  };
});
vi.mock('../../src/globe/environment', () => ({ createEnvironment: () => parts.environment, globeCredits: () => [] }));
vi.mock('../../src/globe/quality', () => ({ createQualityGovernor: () => parts.quality }));
vi.mock('../../src/globe/airportLayer', () => ({ createAirportLayer: () => parts.airports }));
vi.mock('../../src/globe/tzLayer', () => ({ createTzLayer: () => parts.zones }));
vi.mock('../../src/globe/logbookArcs', () => ({ createLogbookArcs: () => parts.logbook }));
vi.mock('../../src/globe/selectionLayer', () => ({ createSelectionLayer: () => parts.selection }));
vi.mock('../../src/globe/fleetLayer', () => ({ createFleetLayer: () => parts.fleet }));
vi.mock('../../src/globe/cameraDirector', () => ({ createCameraDirector: () => parts.director }));
vi.mock('cesium', async (load) => ({
  ...await load<typeof import('cesium')>(),
  ScreenSpaceEventHandler: class {
    setInputAction(action: (event: unknown) => void, type: number) { parts.inputs.set(type, action); }
    destroy() {}
  },
}));

const START = 1_700_000_000;
const END = START + 300;
const track = [
  { longitude: 10, latitude: 20, altitude: 1000, timestamp: START },
  { longitude: 11, latitude: 21, altitude: 1100, timestamp: END },
];
const A: Flight = {
  icao24: 'a', callsign: 'AAA1', originCountry: 'US', longitude: 10, latitude: 20, baroAltitude: 10000,
  velocity: 200, trueTrack: 90, onGround: false, lastContact: END, track,
};
const B: Flight = { ...A, icao24: 'b', callsign: 'BBB2', longitude: 30 };

function makeViewer() {
  const ticks = new Set<() => void>();
  const frames = new Set<() => void>();
  const on = (set: Set<() => void>) => ({
    addEventListener: (fn: () => void) => { set.add(fn); return () => set.delete(fn); },
  });
  const clock = {
    currentTime: JulianDate.fromDate(new Date(0)), startTime: undefined, stopTime: undefined,
    clockRange: undefined, multiplier: 0, shouldAnimate: false, onTick: on(ticks),
  };
  return {
    clock,
    scene: { canvas: document.createElement('canvas'), requestRender: vi.fn(), preUpdate: on(frames) },
    isDestroyed: () => false,
    /** Moves the clock as Cesium would, then draws. */
    advanceTo(seconds: number) {
      clock.currentTime = JulianDate.fromDate(new Date(seconds * 1000));
      ticks.forEach((fn) => fn());
      frames.forEach((fn) => fn());
    },
    frame: () => frames.forEach((fn) => fn()),
  };
}

let viewer: ReturnType<typeof makeViewer>;
const mount = () => renderHook(() => useGlobe(viewer as unknown as Viewer));
const clockSeconds = () => JulianDate.toDate(viewer.clock.currentTime).getTime() / 1000;

beforeEach(() => {
  vi.clearAllMocks();
  parts.zones.show.mockResolvedValue(0);
  parts.inputs.clear();
  viewer = makeViewer();
  useUiStore.setState(useUiStore.getInitialState(), true);
  useSettingsStore.getState().resetSettings();
  useFlightStore.setState({ selectedFlightId: null });
  useFlightStore.getState().setFlights([A, B]);
});

afterEach(cleanup);

describe('useGlobe scene', () => {
  it('publishes the camera while mounted and destroys every part afterwards', () => {
    const { unmount } = mount();
    expect(useGlobeApi.getState().api).not.toBeNull();
    unmount();
    expect(useGlobeApi.getState().api).toBeNull();
    for (const part of [parts.environment, parts.quality, parts.airports, parts.zones, parts.logbook, parts.selection, parts.fleet, parts.director]) {
      expect(part.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('flies once per selection, not on every refresh of the data', () => {
    mount();
    act(() => useFlightStore.getState().selectFlight('a'));
    act(() => useFlightStore.getState().setFlights([{ ...A, latitude: 21 }, B]));
    expect(parts.director.flyToFlight).toHaveBeenCalledExactlyOnceWith('a');
    act(() => useFlightStore.getState().selectFlight('b'));
    expect(parts.director.flyToFlight).toHaveBeenLastCalledWith('b');
  });

  it('stops following when the selection is cleared', () => {
    mount();
    act(() => useFlightStore.getState().selectFlight('a'));
    act(() => useUiStore.getState().setFollowMode('chase'));
    expect(parts.director.setFollow).toHaveBeenLastCalledWith('chase', 0);
    act(() => useFlightStore.getState().selectFlight(null));
    expect(useUiStore.getState().followMode).toBe('free');
    expect(parts.director.setFollow).toHaveBeenLastCalledWith('free', -1);
  });

  it('stops following when another view is asked for', () => {
    mount();
    act(() => useFlightStore.getState().selectFlight('a'));
    act(() => useUiStore.getState().setFollowMode('orbit'));
    act(() => useGlobeApi.getState().api?.home());
    expect(parts.director.home).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().followMode).toBe('free');
  });

  it('draws the leg being flown at the clock’s time', () => {
    const leg = (n: number, t: number) => ({
      id: `leg/${n}`, icao24: 'a', cs: `LEG${n}`, r: null, ty: null, al: null,
      dep: { ap: null, t, conf: '' }, arr: { ap: null, t: t + 100, conf: '' }, km: 500, maxAltFt: 1, hours: [],
    });
    useCatalogStore.getState().setIndex([leg(1, START), leg(2, START + 200)], new Map(), new Map(), null);
    mount();
    act(() => useFlightStore.getState().selectFlight('a'));
    expect(parts.selection.show.mock.lastCall?.[0]).toMatchObject({ callsign: 'LEG2' });
    act(() => useUiStore.getState().seek(START * 1000));
    expect(parts.selection.show.mock.lastCall?.[0]).toMatchObject({ callsign: 'LEG1' });
    act(() => useCatalogStore.getState().setIndex([], new Map(), new Map(), null));
  });

  it('selects the aircraft under a click and keeps the selection when empty sky is clicked', () => {
    mount();
    const click = [...parts.inputs.values()][0];
    parts.fleet.pick.mockReturnValue('b');
    act(() => click({ position: {} }));
    expect(useFlightStore.getState().selectedFlightId).toBe('b');
    parts.fleet.pick.mockReturnValue(null);
    act(() => click({ position: {} }));
    expect(useFlightStore.getState().selectedFlightId).toBe('b');
  });

  it('evaluates the fleet only when the time or the picture changed', () => {
    mount();
    viewer.frame();
    expect(parts.fleet.update).toHaveBeenCalledTimes(1);
    viewer.frame();
    expect(parts.fleet.update).toHaveBeenCalledTimes(1);
    expect(parts.director.update).toHaveBeenLastCalledWith(null);
    act(() => viewer.advanceTo(END + 5));
    expect(parts.fleet.update).toHaveBeenCalledTimes(2);
  });
});

describe('useGlobe clock', () => {
  it('opens on the last observation when motion is projected beyond it', () => {
    mount();
    expect(clockSeconds()).toBe(END);
    expect(useUiStore.getState().timeWindow).toEqual({ start: START * 1000, recordedEnd: END * 1000, end: (END + 3600) * 1000 });
  });

  it('opens on the first observation when only the recording is shown', () => {
    useSettingsStore.getState().setSettings({ projectMotion: false });
    mount();
    expect(clockSeconds()).toBe(START);
    expect(useUiStore.getState().timeWindow?.end).toBe(END * 1000);
  });

  it('keeps the time when the same recording is refreshed', () => {
    mount();
    act(() => useUiStore.getState().seek((START + 100) * 1000));
    expect(clockSeconds()).toBe(START + 100);
    act(() => useFlightStore.getState().setFlights([A, B]));
    expect(clockSeconds()).toBe(START + 100);
  });

  it('follows play, pause and speed without moving the clock', () => {
    mount();
    act(() => useUiStore.setState({ playbackPlaying: true, playbackSpeed: 60 }));
    expect(viewer.clock).toMatchObject({ multiplier: 60, shouldAnimate: true });
    act(() => useUiStore.setState({ playbackPlaying: false, playbackSpeed: 300 }));
    expect(viewer.clock).toMatchObject({ multiplier: 300, shouldAnimate: false });
    expect(clockSeconds()).toBe(END);
  });

  it('stops at the end, or starts again when loop is on', () => {
    useSettingsStore.getState().setSettings({ loop: false });
    mount();
    act(() => useUiStore.getState().setPlaybackPlaying(true));
    act(() => viewer.advanceTo(END + 3600));
    expect(useUiStore.getState().playbackPlaying).toBe(false);

    act(() => useSettingsStore.getState().setSettings({ loop: true }));
    act(() => useUiStore.getState().setPlaybackPlaying(true));
    act(() => viewer.advanceTo(END + 3600));
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    expect(clockSeconds()).toBe(END);
  });

  it('runs on into the next recorded hour', () => {
    useUiStore.setState({ loadedHour: 4, dayHours: [0, 0, 0, 0, 2, 7] });
    mount();
    expect(useUiStore.getState().timeWindow?.end).toBe(END * 1000);
    act(() => useUiStore.getState().setPlaybackPlaying(true));
    act(() => viewer.advanceTo(END));
    expect(useUiStore.getState()).toMatchObject({ selectedHour: 5, pendingSeek: { time: new Date(END * 1000), playing: true } });
  });
});
