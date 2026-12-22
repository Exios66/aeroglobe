import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Position } from 'geojson';
import type { Topology } from 'topojson-specification';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasTileProvider,
  clipRing,
  drawTile,
  graticule,
  pathsFromLines,
  shapeFromRings,
  unwrapPath,
  unwrapRing,
  worldFromTopology,
  type Bounds,
  type TileContext,
  type VectorLayer,
} from '../../src/globe/vectorTiles';

type Point = [number, number];

/** Records what a tile draws: filled polygons and stroked runs, in pixels. */
function recorder() {
  let path: Point[][] = [];
  const fills: Point[][][] = [];
  const strokes: { runs: Point[][]; dashOffset: number }[] = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'round', lineDashOffset: 0,
    beginPath: () => { path = []; },
    moveTo: (x: number, y: number) => { path.push([[x, y]]); },
    lineTo: (x: number, y: number) => { path[path.length - 1].push([x, y]); },
    closePath: () => undefined,
    fill: () => { fills.push(path); },
    stroke: () => { strokes.push({ runs: path, dashOffset: ctx.lineDashOffset }); },
    save: () => undefined, restore: () => undefined, rect: () => undefined, clip: () => undefined,
    scale: () => undefined, fillRect: () => undefined, clearRect: () => undefined, setLineDash: () => undefined,
  };
  return { ctx: ctx as unknown as TileContext, fills, strokes };
}

/** Even-odd test over the recorded rings, as the canvas would fill them. */
function painted(rings: Point[][], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function tileAt(lon: number, lat: number, level: number): Bounds {
  const span = 180 / 2 ** level;
  const west = Math.floor((lon + 180) / span) * span - 180;
  const north = 90 - Math.floor((90 - lat) / span) * span;
  return { west, north, east: west + span, south: north - span };
}

const world = worldFromTopology(JSON.parse(
  readFileSync(join(process.cwd(), 'public/geo/countries-50m.json'), 'utf8'),
) as Topology);

function isLand(lon: number, lat: number, level: number): boolean {
  const tile = tileAt(lon, lat, level);
  const { ctx, fills } = recorder();
  drawTile(ctx, tile, 512, [{ kind: 'fill', shapes: world.land, color: '#fff' }]);
  const scale = 512 / (tile.east - tile.west);
  return painted(fills[0], (lon - tile.west) * scale, (tile.north - lat) * scale);
}

describe('unwrapping', () => {
  it('keeps longitude continuous over the antimeridian', () => {
    const path = unwrapPath([[170, 0], [-170, 5], [-160, 5]]);
    expect(path.east - path.west).toBe(30);
    expect(Math.abs(path.points[2] - path.points[0])).toBe(20);
  });

  it('closes a ring that goes round the Earth along the pole it encloses', () => {
    const ring = unwrapRing([[-180, -70], [-60, -72], [60, -68], [180, -70]]);
    expect(ring.south).toBe(-90);
    expect(ring.east - ring.west).toBe(360);
  });

  it('puts holes on the same turn as their outline', () => {
    const shape = shapeFromRings([
      [[170, 0], [-160, 0], [-160, 20], [170, 20], [170, 0]],
      [[-178, 5], [-170, 5], [-170, 10], [-178, 10], [-178, 5]],
    ]);
    const [outer, hole] = shape.rings;
    expect(hole.west).toBeGreaterThan(outer.west);
    expect(hole.east).toBeLessThan(outer.east);
  });

  it('drops the cuts that flat maps add at the antimeridian and pole', () => {
    const line: Position[] = [[170, -80], [180, -80], [180, -90], [-180, -90], [-180, -80], [-170, -80]];
    const paths = pathsFromLines([line]);
    expect(paths).toHaveLength(2);
    expect(paths.map((path) => path.points.length)).toEqual([4, 4]);
  });
});

describe('clipRing', () => {
  const box: Bounds = { west: 0, south: 0, east: 10, north: 10 };

  it('trims a ring to the box', () => {
    const points = clipRing([-5, -5, 5, -5, 5, 5, -5, 5], 0, box);
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i]).toBeGreaterThanOrEqual(0);
      expect(points[i]).toBeLessThanOrEqual(5);
      expect(points[i + 1]).toBeGreaterThanOrEqual(0);
    }
    expect(points.length).toBe(8);
  });

  it('returns nothing for a ring elsewhere, and the box for a ring all round it', () => {
    expect(clipRing([20, 20, 30, 20, 30, 30], 0, box)).toEqual([]);
    const all = clipRing([-90, -90, 90, -90, 90, 90, -90, 90], 0, box);
    expect(new Set(all)).toEqual(new Set([0, 10]));
  });
});

describe('drawTile on the bundled coastlines', () => {
  it.each([
    ['Paris', 2.35, 48.85, true],
    ['Kansas', -98, 38, true],
    ['mid Atlantic', -40, 30, false],
    ['the South Pole', 10, -89.5, true],
    ['Antarctica by the antimeridian', 179.5, -86, true],
    ['the North Pole', 10, 89.5, false],
    ['Chukotka, west of the antimeridian', 178, 67.5, true],
    ['Chukotka, east of the antimeridian', -178, 66.5, true],
    ['the Caspian Sea', 50.5, 42, false],
  ])('puts land in the right place: %s', (_name, lon, lat, expected) => {
    for (const level of [0, 2, 5]) expect(isLand(lon, lat, level)).toBe(expected);
  });

  it('never sends the canvas coordinates far outside a deep tile', () => {
    const { ctx, fills } = recorder();
    drawTile(ctx, tileAt(100, 60, 11), 512, [{ kind: 'fill', shapes: world.land, color: '#fff' }]);
    for (const [x, y] of fills[0].flat()) {
      expect(Math.abs(x)).toBeLessThan(600);
      expect(Math.abs(y)).toBeLessThan(600);
    }
  });

  it('separates coast from shared borders', () => {
    const near = (lon: number, lat: number) => world.borders.some((path) => {
      for (let i = 0; i < path.points.length; i += 2) {
        if (Math.hypot(path.points[i] - lon, path.points[i + 1] - lat) < 0.3) return true;
      }
      return false;
    });
    expect(near(7.6, 47.6)).toBe(true); // Basel, where France, Germany and Switzerland meet
    expect(near(-5.7, 50.05)).toBe(false); // Land's End
  });
});

describe('dashes', () => {
  it('carry on in step from one tile to the next', () => {
    const [path] = pathsFromLines([[[-20, 0], [0, 0], [20, 0]]]);
    const layers: VectorLayer[] = [{ kind: 'line', paths: [path], color: '#fff', width: 1, dash: [6, 4] }];
    const { ctx, strokes } = recorder();
    drawTile(ctx, { west: 11.25, east: 22.5, south: 0, north: 11.25 }, 512, layers);
    expect(strokes[0].runs[0][0][0]).toBeCloseTo((0 - 11.25) * (512 / 11.25));
    expect(strokes[0].dashOffset).toBeCloseTo(20 * (512 / 11.25));
  });
});

describe('graticule', () => {
  it('has 15 degree lines and the five named circles', () => {
    const { grid, circles } = graticule();
    const meridians = grid.filter((path) => path.west === path.east).map((path) => path.west);
    expect(meridians).toHaveLength(24);
    expect(meridians).toContain(-75);
    expect(circles.map((path) => Math.round(path.north * 10) / 10).sort((a, b) => a - b)).toEqual([-66.6, -23.4, 0, 23.4, 66.6]);
  });
});

describe('CanvasTileProvider', () => {
  afterEach(() => vi.useRealTimers());

  it('makes tiles in order, reports them, and defers when it has enough waiting', async () => {
    vi.useFakeTimers();
    const onTile = vi.fn();
    const tiles: Bounds[] = [];
    const provider = new CanvasTileProvider({
      paint: (tile) => {
        tiles.push(tile);
        return document.createElement('canvas');
      },
      maximumLevel: 4,
      onTile,
    });
    const first = provider.requestImage(3, 1, 1);
    for (let i = 0; i < 15; i++) void provider.requestImage(i, 0, 4);
    expect(provider.requestImage(0, 0, 4)).toBeUndefined();
    await vi.runAllTimersAsync();
    await expect(first).resolves.toBeInstanceOf(HTMLCanvasElement);
    expect(tiles[0]).toEqual({ west: 90, east: 180, north: 0, south: -90 });
    expect(tiles).toHaveLength(16);
    expect(onTile).toHaveBeenCalled();
  });

  it('rejects waiting tiles when cancelled', async () => {
    const provider = new CanvasTileProvider({ paint: () => document.createElement('canvas'), maximumLevel: 4 });
    const tile = provider.requestImage(0, 0, 0);
    provider.cancel();
    await expect(tile).rejects.toThrow('no longer needed');
  });
});
