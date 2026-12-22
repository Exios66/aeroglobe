import { Event as CesiumEvent, GeographicTilingScheme, type ImageryProvider, type Rectangle } from 'cesium';
import { feature, mesh } from 'topojson-client';
import type { MultiLineString, MultiPolygon, Polygon, Position } from 'geojson';
import type { GeometryCollection, GeometryObject, Topology } from 'topojson-specification';

/**
 * Imagery drawn in the browser. Polygons and lines are rasterised for each tile the globe asks
 * for, so edges stay crisp at every zoom without a map server.
 */

const DEG = Math.PI / 180;

/** Longitude and latitude limits in degrees. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * A run of positions as flat longitude, latitude pairs in degrees. Longitude is continuous, so a
 * path over the antimeridian runs past 180 rather than jumping to -180.
 */
export interface VectorPath extends Bounds {
  points: Float64Array;
  /** Ground distance from the start to each point, in degrees of arc; keeps dashes in step between tiles. */
  along?: Float64Array;
}

/** A polygon: its outline, then any holes. */
export interface VectorShape extends Bounds {
  rings: VectorPath[];
}

export type VectorLayer =
  | { kind: 'fill'; shapes: readonly VectorShape[]; color: string }
  | {
    kind: 'line';
    paths: readonly VectorPath[];
    color: string;
    /** Stroke width in tile pixels; about one screen pixel each at most. */
    width: number;
    /** Dash and gap lengths in tile pixels. */
    dash?: [number, number];
  };

function bounded(points: Float64Array): VectorPath {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    west = Math.min(west, points[i]);
    east = Math.max(east, points[i]);
    south = Math.min(south, points[i + 1]);
    north = Math.max(north, points[i + 1]);
  }
  return { points, west, south, east, north };
}

function shift(path: VectorPath, degrees: number): VectorPath {
  if (degrees === 0) return path;
  const points = path.points.slice();
  for (let i = 0; i < points.length; i += 2) points[i] += degrees;
  return { ...path, points, west: path.west + degrees, east: path.east + degrees };
}

const middle = (bounds: Bounds) => (bounds.west + bounds.east) / 2;

/** Makes longitude continuous along a path and centres the result within -180 to 180. */
export function unwrapPath(positions: readonly Position[]): VectorPath {
  const points = new Float64Array(positions.length * 2);
  let turn = 0;
  for (let i = 0; i < positions.length; i++) {
    const [lon, lat] = positions[i];
    if (i > 0) {
      const jump = lon - positions[i - 1][0];
      if (jump > 180) turn -= 360;
      else if (jump < -180) turn += 360;
    }
    points[i * 2] = lon + turn;
    points[i * 2 + 1] = lat;
  }
  const path = bounded(points);
  return shift(path, -360 * Math.round(middle(path) / 360));
}

/**
 * Like {@link unwrapPath} for a closed ring. A ring that goes all the way round the Earth encloses
 * a pole (Antarctica does), so it is closed along that pole instead of across the map.
 */
export function unwrapRing(positions: readonly Position[]): VectorPath {
  const path = unwrapPath(positions);
  const { points } = path;
  const last = points.length - 2;
  if (last < 2 || Math.abs(points[last] - points[0]) < 180) return path;
  const pole = path.north + path.south < 0 ? -90 : 90;
  const closed = new Float64Array(points.length + 4);
  closed.set(points);
  closed.set([points[last], pole, points[0], pole], points.length);
  return bounded(closed);
}

/** Builds a drawable shape from GeoJSON polygon coordinates. */
export function shapeFromRings(rings: readonly (readonly Position[])[]): VectorShape {
  const outer = unwrapRing(rings[0]);
  const holes = rings.slice(1).map((ring) => {
    const hole = unwrapRing(ring);
    return shift(hole, 360 * Math.round((middle(outer) - middle(hole)) / 360));
  });
  const { west, south, east, north } = outer;
  return { rings: [outer, ...holes], west, south, east, north };
}

/** The polygons of a GeoJSON geometry as drawable shapes. */
export function shapesFromGeometry(geometry: Polygon | MultiPolygon): VectorShape[] {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.filter((rings) => (rings[0]?.length ?? 0) >= 4).map(shapeFromRings);
}

const onSeam = (a: Position, b: Position) => (
  (Math.abs(a[0]) > 179.99 && Math.abs(b[0]) > 179.99) || (Math.abs(a[1]) > 89.9 && Math.abs(b[1]) > 89.9)
);

/** Lines ready to stroke, leaving out the cuts along the antimeridian and poles that flat map files add. */
export function pathsFromLines(lines: readonly (readonly Position[])[]): VectorPath[] {
  const paths: VectorPath[] = [];
  for (const line of lines) {
    let run: Position[] = line.length > 0 ? [line[0]] : [];
    for (let i = 1; i < line.length; i++) {
      if (onSeam(line[i - 1], line[i])) {
        if (run.length > 1) paths.push(unwrapPath(run));
        run = [];
      }
      run.push(line[i]);
    }
    if (run.length > 1) paths.push(unwrapPath(run));
  }
  return paths;
}

/** Shared or outer edges of a TopoJSON object, each drawn once. `keep` sees the areas on both sides. */
export function meshPaths(
  topology: Topology,
  object: GeometryObject,
  keep: (a: GeometryObject, b: GeometryObject) => boolean,
): VectorPath[] {
  const lines: MultiLineString = mesh(topology, object as Parameters<typeof mesh>[1], keep);
  return pathsFromLines(lines.coordinates);
}

/** Clips a ring to a rectangle, one side at a time (Sutherland and Hodgman). */
export function clipRing(points: ArrayLike<number>, offset: number, box: Bounds): number[] {
  let input: number[] = [];
  for (let i = 0; i < points.length; i += 2) input.push(points[i] + offset, points[i + 1]);
  const sides: [axis: 0 | 1, limit: number, sign: 1 | -1][] = [
    [0, box.west, 1],
    [0, box.east, -1],
    [1, box.south, 1],
    [1, box.north, -1],
  ];
  for (const [axis, limit, sign] of sides) {
    if (input.length === 0) break;
    const output: number[] = [];
    let px = input[input.length - 2];
    let py = input[input.length - 1];
    let previousInside = ((axis === 0 ? px : py) - limit) * sign >= 0;
    for (let i = 0; i < input.length; i += 2) {
      const x = input[i];
      const y = input[i + 1];
      const inside = ((axis === 0 ? x : y) - limit) * sign >= 0;
      if (inside !== previousInside) {
        if (axis === 0) output.push(limit, py + ((y - py) * (limit - px)) / (x - px));
        else output.push(px + ((x - px) * (limit - py)) / (y - py), limit);
      }
      if (inside) output.push(x, y);
      px = x;
      py = y;
      previousInside = inside;
    }
    input = output;
  }
  return input;
}

/** The part of a 2D canvas context that tiles are drawn with. */
export type TileContext = Pick<
  CanvasRenderingContext2D,
  | 'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'fill' | 'stroke' | 'save' | 'restore' | 'rect' | 'clip'
  | 'scale' | 'fillRect' | 'clearRect' | 'setLineDash' | 'lineDashOffset' | 'lineWidth' | 'lineCap' | 'lineJoin'
  | 'fillStyle' | 'strokeStyle'
>;

/** Points closer together than this many pixels are merged while drawing. */
const DETAIL_PX = 0.4;
/** Strokes are widened east to west by up to this much, to offset the squeeze of meridians toward the poles. */
const MAX_STRETCH = 6;
/** Tallest strip of latitude drawn with one stroke shape, in degrees. */
const BAND_DEG = 11.25;

const overlaps = (item: Bounds, offset: number, box: Bounds) => (
  item.east + offset >= box.west && item.west + offset <= box.east && item.north >= box.south && item.south <= box.north
);

function pad(box: Bounds, degrees: number): Bounds {
  return { west: box.west - degrees, south: box.south - degrees, east: box.east + degrees, north: box.north + degrees };
}

function traceShapes(
  ctx: TileContext,
  shapes: readonly VectorShape[],
  tile: Bounds,
  scale: number,
): void {
  const box = pad(tile, 4 / scale);
  for (const offset of [-360, 0, 360]) {
    for (const shape of shapes) {
      if (!overlaps(shape, offset, box)) continue;
      for (const ring of shape.rings) {
        if (!overlaps(ring, offset, box)) continue;
        const points = clipRing(ring.points, offset, box);
        if (points.length < 6) continue;
        let lastX = Infinity;
        let lastY = Infinity;
        for (let i = 0; i < points.length; i += 2) {
          const x = (points[i] - tile.west) * scale;
          const y = (tile.north - points[i + 1]) * scale;
          if (i === 0) ctx.moveTo(x, y);
          else if (Math.abs(x - lastX) + Math.abs(y - lastY) >= DETAIL_PX) ctx.lineTo(x, y);
          else continue;
          lastX = x;
          lastY = y;
        }
        ctx.closePath();
      }
    }
  }
}

function measure(path: VectorPath): Float64Array {
  if (path.along) return path.along;
  const { points } = path;
  const along = new Float64Array(points.length / 2);
  for (let i = 1; i < along.length; i++) {
    const dx = (points[i * 2] - points[i * 2 - 2]) * Math.cos(points[i * 2 + 1] * DEG);
    along[i] = along[i - 1] + Math.hypot(dx, points[i * 2 + 1] - points[i * 2 - 1]);
  }
  path.along = along;
  return along;
}

function strokeBand(
  ctx: TileContext,
  layer: Extract<VectorLayer, { kind: 'line' }>,
  tile: Bounds,
  band: Bounds,
  scale: number,
): void {
  const stretch = Math.min(MAX_STRETCH, 1 / Math.max(1e-6, Math.cos(((band.south + band.north) / 2) * DEG)));
  const box = pad(band, (layer.width * stretch + 2) / scale);
  const paint = () => {
    ctx.save();
    ctx.scale(stretch, 1);
    ctx.stroke();
    ctx.restore();
  };
  if (!layer.dash) ctx.beginPath();
  for (const offset of [-360, 0, 360]) {
    for (const path of layer.paths) {
      if (!overlaps(path, offset, box)) continue;
      const { points } = path;
      let drawing = false;
      let lastX = 0;
      let lastY = 0;
      for (let i = 2; i < points.length; i += 2) {
        const ax = points[i - 2] + offset;
        const bx = points[i] + offset;
        const ay = points[i - 1];
        const by = points[i + 1];
        const visible = Math.max(ax, bx) >= box.west && Math.min(ax, bx) <= box.east
          && Math.max(ay, by) >= box.south && Math.min(ay, by) <= box.north;
        if (!visible) {
          if (drawing && layer.dash) paint();
          drawing = false;
          continue;
        }
        if (!drawing) {
          lastX = (ax - tile.west) * scale;
          lastY = (tile.north - ay) * scale;
          if (layer.dash) {
            ctx.beginPath();
            ctx.lineDashOffset = measure(path)[i / 2 - 1] * scale;
          }
          ctx.moveTo(lastX, lastY);
          drawing = true;
        }
        const x = (bx - tile.west) * scale;
        const y = (tile.north - by) * scale;
        if (Math.abs(x - lastX) + Math.abs(y - lastY) < DETAIL_PX && i < points.length - 2) continue;
        ctx.lineTo(x, y);
        lastX = x;
        lastY = y;
      }
      if (drawing && layer.dash) paint();
    }
  }
  if (!layer.dash) paint();
}

/** Draws every layer, in order, for the area `tile` onto a square canvas of `size` pixels. */
export function drawTile(ctx: TileContext, tile: Bounds, size: number, layers: readonly VectorLayer[], background?: string): void {
  const scale = size / (tile.east - tile.west);
  ctx.clearRect(0, 0, size, size);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  const bands = Math.max(1, Math.ceil((tile.north - tile.south) / BAND_DEG));
  const bandDeg = (tile.north - tile.south) / bands;
  for (const layer of layers) {
    if (layer.kind === 'fill') {
      ctx.fillStyle = layer.color;
      ctx.beginPath();
      traceShapes(ctx, layer.shapes, tile, scale);
      ctx.fill('evenodd');
      continue;
    }
    ctx.strokeStyle = layer.color;
    ctx.lineWidth = layer.width;
    ctx.setLineDash(layer.dash ?? []);
    for (let index = 0; index < bands; index++) {
      const north = tile.north - index * bandDeg;
      const band = { west: tile.west, east: tile.east, north, south: north - bandDeg };
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, index * bandDeg * scale, size, bandDeg * scale);
      ctx.clip();
      strokeBand(ctx, layer, tile, band, scale);
      ctx.restore();
    }
  }
}

/** What a tile can be made of: a drawing, or raw pixels. */
export type TileImage = HTMLCanvasElement | ImageData;

interface CanvasTileOptions {
  /** Makes the tile covering `tile`, `TILE_PX` pixels square. */
  paint: (tile: Bounds) => TileImage;
  maximumLevel: number;
  /** Called when tiles are ready; the globe renders on request, so it has to be told. */
  onTile?: () => void;
}

/** Width and height of a tile. */
export const TILE_PX = 512;
/** Size reported to Cesium: half the true size, so it fetches one level finer than it would otherwise. */
const NOMINAL_PX = 256;
/** Tiles waiting to be made; past this Cesium is asked to come back, which keeps nearby tiles first. */
const MAX_QUEUE = 16;
/** Milliseconds of work before yielding to the page. */
const SLICE_MS = 7;

interface Job {
  tile: Bounds;
  resolve: (image: TileImage) => void;
  reject: (error: unknown) => void;
}

/**
 * A Cesium imagery provider whose tiles are made in the page, a few milliseconds at a time, on a
 * grid of longitude and latitude with two tiles at level 0.
 */
export class CanvasTileProvider {
  readonly tileWidth = NOMINAL_PX;
  readonly tileHeight = NOMINAL_PX;
  readonly minimumLevel = 0;
  readonly maximumLevel: number;
  readonly tilingScheme = new GeographicTilingScheme();
  readonly errorEvent = new CesiumEvent();
  readonly hasAlphaChannel = true;
  readonly tileDiscardPolicy = undefined;
  readonly credit = undefined;
  readonly proxy = undefined;

  private readonly options: CanvasTileOptions;
  private queue: Job[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: CanvasTileOptions) {
    this.options = options;
    this.maximumLevel = options.maximumLevel;
  }

  get rectangle(): Rectangle {
    return this.tilingScheme.rectangle;
  }

  getTileCredits(): [] {
    return [];
  }

  pickFeatures(): undefined {
    return undefined;
  }

  requestImage(x: number, y: number, level: number): Promise<TileImage> | undefined {
    if (this.queue.length >= MAX_QUEUE) return undefined;
    const span = 180 / 2 ** level;
    const west = -180 + x * span;
    const north = 90 - y * span;
    return new Promise((resolve, reject) => {
      this.queue.push({ tile: { west, north, east: west + span, south: north - span }, resolve, reject });
      this.timer ??= setTimeout(this.drain, 0);
    });
  }

  /** The same object, typed for `ImageryLayer`: Cesium's class type also demands members it treats as optional. */
  asImagery(): ImageryProvider {
    return this as unknown as ImageryProvider;
  }

  /** Drops tiles not yet made. */
  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const job of this.queue) job.reject(new Error('Tile no longer needed'));
    this.queue = [];
  }

  private readonly drain = (): void => {
    this.timer = undefined;
    const deadline = performance.now() + SLICE_MS;
    while (this.queue.length > 0 && performance.now() < deadline) {
      const job = this.queue.shift()!;
      try {
        job.resolve(this.options.paint(job.tile));
      } catch (error) {
        job.reject(error);
      }
    }
    if (this.queue.length > 0) this.timer = setTimeout(this.drain, 0);
    // After the promise callbacks, so the frame that follows can upload the tiles.
    setTimeout(() => this.options.onTile?.(), 0);
  };
}

/** A square canvas with its drawing context. */
export function createTileCanvas(size: number, readable = false): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: readable });
  if (!ctx) throw new Error('This browser has no 2D canvas');
  return [canvas, ctx];
}

interface VectorTileOptions {
  layers: readonly VectorLayer[];
  /** Painted under everything. For line-only overlays use the line colour at about 1% opacity. */
  background?: string;
  maximumLevel?: number;
  onTile?: () => void;
}

/** Imagery drawn from vector layers. */
export class VectorTileProvider extends CanvasTileProvider {
  constructor({ layers, background, maximumLevel = 11, onTile }: VectorTileOptions) {
    super({
      paint: (tile) => {
        const [canvas, ctx] = createTileCanvas(TILE_PX);
        drawTile(ctx, tile, TILE_PX, layers, background);
        return canvas;
      },
      maximumLevel,
      onTile,
    });
  }
}

/** Coastlines and borders of the whole world, ready to draw. */
export interface WorldGeometry {
  land: VectorShape[];
  coast: VectorPath[];
  borders: VectorPath[];
}

/** Splits the world-atlas file into land, coastline, and the borders between countries. */
export function worldFromTopology(topology: Topology): WorldGeometry {
  const { countries, land } = topology.objects as { countries: GeometryCollection; land: GeometryCollection };
  return {
    land: feature(topology, land).features.flatMap((item) => (
      item.geometry.type === 'Polygon' || item.geometry.type === 'MultiPolygon' ? shapesFromGeometry(item.geometry) : []
    )),
    coast: meshPaths(topology, countries, (a, b) => a === b),
    borders: meshPaths(topology, countries, (a, b) => a !== b),
  };
}

let world: Promise<WorldGeometry> | undefined;

/** Loads the bundled Natural Earth outlines once; a failed load can be tried again. */
export function loadWorld(): Promise<WorldGeometry> {
  world ??= fetch(`${import.meta.env.BASE_URL}geo/countries-50m.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`Coastlines failed to load (${response.status})`);
      return response.json() as Promise<Topology>;
    })
    .then(worldFromTopology)
    .catch((error: unknown) => {
      world = undefined;
      throw error;
    });
  return world;
}

/** Obliquity of the ecliptic, which places the tropics and polar circles. */
const OBLIQUITY = 23.436;

function parallel(lat: number): VectorPath {
  return pathsFromLines([Array.from({ length: 73 }, (_, i): Position => [-180 + i * 5, lat])])[0];
}

/** A 15 degree grid, which is also one hour of the Earth's turn, and the five named circles. */
export function graticule(): { grid: VectorPath[]; circles: VectorPath[] } {
  const grid: VectorPath[] = [];
  for (let lon = -180; lon < 180; lon += 15) {
    // Only every sixth meridian reaches the poles, where they would otherwise crowd together.
    const top = lon % 90 === 0 ? 90 : 75;
    const points = new Float64Array([lon, -top, lon, 0, lon, top]);
    grid.push(bounded(points));
  }
  for (let lat = -75; lat <= 75; lat += 15) if (lat !== 0) grid.push(parallel(lat));
  const polar = 90 - OBLIQUITY;
  return { grid, circles: [0, OBLIQUITY, -OBLIQUITY, polar, -polar].map(parallel) };
}
