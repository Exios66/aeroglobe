import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewer } from 'cesium';
import { createSelectionLayer, projectedPath, recordedPaths } from '../../src/globe/selectionLayer';
import { loggedRoutes } from '../../src/globe/logbookArcs';
import { Fleet } from '../../src/sim/fleet';
import type { Flight, FlightTrackPoint } from '../../src/types/flight';

const T0 = 1_760_000_000;

function flight(track: FlightTrackPoint[], over: Partial<Flight> = {}): Flight {
  const last = track[track.length - 1];
  return {
    icao24: 'abc123', callsign: 'TEST1', originCountry: '', longitude: last.longitude, latitude: last.latitude,
    baroAltitude: last.altitude, velocity: 230, trueTrack: 90, onGround: false, lastContact: last.timestamp, track, ...over,
  };
}

const eastbound = (count: number, stepS: number, lon = 0): FlightTrackPoint[] => Array.from({ length: count }, (_, i) => ({
  longitude: ((lon + i * stepS * 0.002 + 540) % 360) - 180, latitude: 0, altitude: 10_000, timestamp: T0 + i * stepS, speed: 222, heading: 90,
}));

describe('recordedPaths', () => {
  it('runs from the first observation to the last and passes through each one', () => {
    const subject = flight(eastbound(4, 60));
    const [{ path }] = recordedPaths(new Fleet([subject]), subject);
    expect(path[0].time).toBe(T0);
    expect(path[path.length - 1].time).toBe(T0 + 180);
    for (const point of subject.track!) {
      const at = path.find(({ time }) => time === point.timestamp)!;
      expect(at.longitude).toBeCloseTo(point.longitude, 6);
      expect(at.altitudeM).toBeCloseTo(point.altitude, 1);
    }
  });

  it('has nothing to draw for a single observation', () => {
    const subject = flight(eastbound(1, 60));
    expect(recordedPaths(new Fleet([subject]), subject)).toEqual([]);
  });

  it('stays within its vertex budget on long tracks', () => {
    const subject = flight(eastbound(5000, 10));
    const [{ path }] = recordedPaths(new Fleet([subject]), subject, 400);
    expect(path.length).toBeLessThanOrEqual(401);
    expect(path[path.length - 1].time).toBe(T0 + 49_990);
  });

  it('crosses the antimeridian without a gap', () => {
    const subject = flight(eastbound(6, 60, 179.7));
    const [{ path }] = recordedPaths(new Fleet([subject]), subject);
    const steps = path.slice(1).map((point, i) => Math.abs(((point.longitude - path[i].longitude + 540) % 360) - 180));
    expect(Math.max(...steps)).toBeLessThan(0.05);
  });
});

describe('recordedPaths, across a silence', () => {
  /** Two stretches of ten minutes, the second `awayS` later and as far on as it would be flying for `flownS`. */
  const twice = (awayS: number, flownS: number) => {
    const first = eastbound(11, 60);
    const second = eastbound(11, 60, 1.2 + flownS * 0.002).map((point) => ({ ...point, timestamp: point.timestamp + 600 + awayS }));
    return flight([...first, ...second]);
  };

  const spans = (subject: Flight) => recordedPaths(new Fleet([subject]), subject)
    .map(({ path, crossing }) => [path[0].time - T0, path.at(-1)!.time - T0, crossing]);

  it('goes on without a gap where the aircraft flew out of range, and marks that part as a crossing', () => {
    expect(spans(twice(7200, 7200))).toEqual([[0, 600, false], [600, 7800, true], [7800, 8400, false]]);
  });

  it('is in two pieces where it must have landed, and draws nothing between them', () => {
    expect(spans(twice(7200, 600))).toEqual([[0, 600, false], [7800, 8400, false]]);
  });
});

describe('projectedPath', () => {
  it('starts at the last observation and covers the hour', () => {
    const subject = flight(eastbound(3, 60));
    const path = projectedPath(new Fleet([subject]), subject);
    expect(path[0]).toMatchObject({ time: T0 + 120 });
    expect(path[0].longitude).toBeCloseTo(subject.longitude, 6);
    expect(path[path.length - 1].time).toBe(T0 + 120 + 3600);
  });

  it('reaches as far as an aircraft that fell silent before the recording ended is shown', () => {
    const subject = flight(eastbound(3, 60));
    const other = { ...flight(eastbound(4, 60, 20)), icao24: 'def456' };
    const path = projectedPath(new Fleet([subject, other]), subject);
    expect(path[path.length - 1].time).toBe(T0 + 180 + 3600);
  });

  it('ends early for a descending aircraft', () => {
    const track = eastbound(3, 60).map((point, i) => ({ ...point, altitude: 3000 - i * 480 }));
    const subject = flight(track);
    const path = projectedPath(new Fleet([subject]), subject);
    expect(path.length).toBeGreaterThan(2);
    expect(path[path.length - 1].time).toBeLessThan(T0 + 900);
  });

  it('is empty for a parked aircraft', () => {
    const subject = flight(eastbound(1, 60), { onGround: true, velocity: 0 });
    expect(projectedPath(new Fleet([subject]), subject)).toEqual([]);
  });
});

describe('createSelectionLayer', () => {
  // jsdom has no canvas drawing; the layer copes with a missing context.
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function stage() {
    const shown = new Set<object>();
    const primitives = {
      add: vi.fn((part: object) => { shown.add(part); return part; }),
      remove: vi.fn((part: object) => shown.delete(part)),
    };
    const viewer = { scene: { primitives, requestRender: vi.fn(), preRender: { addEventListener: () => () => undefined } }, isDestroyed: () => false } as unknown as Viewer;
    return { shown, primitives, layer: createSelectionLayer(viewer) };
  }
  const options = { palette: 'dusk', theme: 'night', project: true } as const;

  it('draws once for unchanged inputs and redraws when an option changes', () => {
    const { layer, primitives, shown } = stage();
    const subject = flight(eastbound(3, 60));
    const fleet = new Fleet([subject]);
    layer.show(subject, fleet, options);
    const calls = primitives.add.mock.calls.length;
    const withProjection = shown.size;
    expect(calls).toBeGreaterThan(0);
    layer.show({ ...subject }, fleet, { ...options });
    expect(primitives.add).toHaveBeenCalledTimes(calls);
    layer.show(subject, fleet, { ...options, project: false });
    expect(shown.size).toBeGreaterThan(0);
    expect(shown.size).toBeLessThan(withProjection);
  });

  it('removes everything it drew', () => {
    const { layer, shown } = stage();
    const subject = flight(eastbound(3, 60));
    layer.show(subject, new Fleet([subject]), options);
    layer.show(null, null, options);
    expect(shown.size).toBe(0);
    layer.show(subject, new Fleet([subject]), options);
    layer.destroy();
    expect(shown.size).toBe(0);
  });
});

describe('loggedRoutes', () => {
  const places: Record<string, [number, number]> = { EGLL: [-0.45, 51.47], KJFK: [-73.78, 40.64], RJTT: [139.78, 35.55] };

  it('counts a repeated route once, in either direction, and skips unknown airports', () => {
    const routes = loggedRoutes([
      { id: '1', depIcao: 'EGLL', arrIcao: 'KJFK' },
      { id: '2', depIcao: 'KJFK', arrIcao: 'EGLL' },
      { id: '3', depIcao: 'KJFK', arrIcao: 'RJTT' },
      { id: '4', depIcao: 'KJFK', arrIcao: 'XXXX' },
      { id: '5', depIcao: null, arrIcao: 'RJTT' },
    ], (icao) => places[icao]);
    expect(routes.map(({ flights }) => flights)).toEqual([2, 1]);
  });
});
