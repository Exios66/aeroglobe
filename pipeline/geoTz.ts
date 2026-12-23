import { createRequire } from 'node:module';

/** A longitude/latitude ring, closed (first point repeated last). */
export type Ring = [number, number][];

export interface TzFeature {
  type: 'Feature';
  properties: { tzid: string };
  geometry:
    | { type: 'Polygon'; coordinates: Ring[] }
    | { type: 'MultiPolygon'; coordinates: Ring[][] };
}

/** The quadtree index geo-tz ships beside its geometry file. */
export interface GeoTzIndex {
  timezones: string[];
  lookup: GeoTzNode;
}
/** A branch, a span of the geometry file, or indexes into `timezones` for a cell wholly inside them. */
type GeoTzNode = number[] | { pos: number; len: number } | { [quadrant in 'a' | 'b' | 'c' | 'd']?: GeoTzNode };

// Neither package publishes types; this is the whole surface used here.
const require = createRequire(import.meta.url);
const Pbf = require('pbf') as new (data: Uint8Array) => object;
const geobuf = require('geobuf') as { decode(pbf: object): { features: TzFeature[] } };

// geo-tz stops its index just short of the poles and the antimeridian.
const INDEX_LON = 179.9999;
const INDEX_LAT = 89.9999;
const EDGE_TOLERANCE = 1e-3;

const toEdge = (value: number, limit: number) =>
  Math.abs(value) > limit - EDGE_TOLERANCE ? Math.sign(value) * limit : value;
const stretch = (ring: Ring): Ring => ring.map(([lon, lat]) => [toEdge(lon, 180), toEdge(lat, 90)]);

function rectangle(west: number, south: number, east: number, north: number): Ring {
  return [[west, south], [west, north], [east, north], [east, south], [west, south]];
}

/**
 * Yields every piece of land zone in a geo-tz data product, cut along its quadtree cells.
 * Dissolving the pieces by `tzid` restores the zones. Cells inside two zones, where two clocks
 * are in use, yield one piece for each.
 */
export function* geoTzPieces(index: GeoTzIndex, geometry: Uint8Array): Generator<TzFeature> {
  const stack: { node: GeoTzNode; box: [number, number, number, number] }[] = [
    { node: index.lookup, box: [-INDEX_LON, -INDEX_LAT, INDEX_LON, INDEX_LAT] },
  ];
  while (stack.length > 0) {
    const { node, box } = stack.pop()!;
    const [west, south, east, north] = box;
    if (Array.isArray(node)) {
      const ring = stretch(rectangle(west, south, east, north));
      for (const zone of node) {
        yield { type: 'Feature', properties: { tzid: index.timezones[zone] }, geometry: { type: 'Polygon', coordinates: [ring] } };
      }
    } else if ('len' in node) {
      for (const feature of geobuf.decode(new Pbf(geometry.subarray(node.pos, node.pos + node.len))).features) {
        const shape = feature.geometry;
        yield {
          type: 'Feature',
          properties: { tzid: feature.properties.tzid },
          geometry: shape.type === 'Polygon'
            ? { type: 'Polygon', coordinates: shape.coordinates.map(stretch) }
            : { type: 'MultiPolygon', coordinates: shape.coordinates.map((polygon) => polygon.map(stretch)) },
        };
      }
    } else {
      const midLon = (west + east) / 2;
      const midLat = (south + north) / 2;
      const quadrants = {
        a: [midLon, midLat, east, north],
        b: [west, midLat, midLon, north],
        c: [west, south, midLon, midLat],
        d: [midLon, south, east, midLat],
      } as const;
      for (const quadrant of ['a', 'b', 'c', 'd'] as const) {
        const child = node[quadrant];
        if (child) stack.push({ node: child, box: [...quadrants[quadrant]] });
      }
    }
  }
}

/**
 * The nautical zones ships keep on the high seas: 15 degree bands centred on multiples of 15, with
 * a half band either side of the antimeridian. Names follow the tz database, whose sign is
 * the reverse of common usage: Etc/GMT+5 is five hours behind UTC.
 */
export function nauticalZones(): TzFeature[] {
  return Array.from({ length: 25 }, (_, i) => {
    const hours = i - 12;
    const tzid = hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours < 0 ? '+' : '-'}${Math.abs(hours)}`;
    const ring = rectangle(Math.max(-180, hours * 15 - 7.5), -90, Math.min(180, hours * 15 + 7.5), 90);
    return { type: 'Feature', properties: { tzid }, geometry: { type: 'Polygon', coordinates: [ring] } };
  });
}
