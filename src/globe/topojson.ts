/**
 * Reader for the time-zone polygons (`geo/timezones.topo.json`). Supports quantized delta-encoded
 * arcs, the "negative arc index = reversed" convention, and Polygon / MultiPolygon geometries,
 * which is all the pipeline writes.
 */
export interface TopoJson {
  type: 'Topology';
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, { type?: string; geometries: TopoGeometry[] }>;
}

interface TopoGeometry {
  type: 'Polygon' | 'MultiPolygon';
  arcs: number[][] | number[][][];
  properties: { tzid: string };
}

/** One polygon of a time zone: lon/lat degree pairs. */
export interface TzZone {
  tzid: string;
  /** Exterior boundary ring. */
  outer: [number, number][];
  /** Interior rings (holes), if any. */
  holes: [number, number][][];
  /** West, south, east, north limits of the exterior ring. */
  bounds: [number, number, number, number];
  /** Area of the exterior ring in square degrees. */
  area: number;
}

/** Decodes one arc into a lon/lat polyline, applying the transform and delta accumulation. */
export function decodeArc(topo: TopoJson, index: number): [number, number][] {
  const arc = topo.arcs[index];
  if (!arc) return [];
  const scale = topo.transform?.scale;
  const translate = topo.transform?.translate;
  // Only quantized arcs, which come with a transform, are delta-encoded.
  if (!scale || !translate) return arc.map(([x, y]) => [x, y]);
  let x = 0;
  let y = 0;
  return arc.map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
  });
}

function ringFromArcIndexes(topo: TopoJson, indexes: number[]): [number, number][] {
  const points: [number, number][] = [];
  for (const index of indexes) {
    const decoded = index >= 0 ? decodeArc(topo, index) : decodeArc(topo, ~index).reverse();
    // Contiguous arcs share endpoints; drop the first point when continuing a ring.
    for (let i = points.length ? 1 : 0; i < decoded.length; i++) points.push(decoded[i]);
  }
  return points;
}

function zoneFromRings(topo: TopoJson, tzid: string, rings: number[][]): TzZone {
  const [outer = [], ...holes] = rings.map((ring) => ringFromArcIndexes(topo, ring));
  const bounds: TzZone['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
  let doubleArea = 0;
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const [x, y] = outer[i];
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
    doubleArea += outer[j][0] * y - x * outer[j][1];
  }
  return { tzid, outer, holes, bounds, area: Math.abs(doubleArea) / 2 };
}

/** Decodes every zone polygon, smallest first so that {@link zoneAt} finds enclaves before what surrounds them. */
export function zonesFromTopo(topo: TopoJson): TzZone[] {
  const zones: TzZone[] = [];
  for (const geometry of topo.objects.timezones?.geometries ?? []) {
    const tzid = geometry.properties?.tzid;
    if (!tzid) continue;
    if (geometry.type === 'Polygon') zones.push(zoneFromRings(topo, tzid, geometry.arcs as number[][]));
    else if (geometry.type === 'MultiPolygon') {
      for (const polygon of geometry.arcs as number[][][]) zones.push(zoneFromRings(topo, tzid, polygon));
    }
  }
  // Degenerate rings (fewer than 3 distinct points) cannot form polygons; drop them.
  return zones.filter((zone) => zone.outer.length >= 4).sort((a, b) => a.area - b.area);
}

function pointInRing(lon: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point lies in the zone polygon and outside its holes. */
export function pointInZone(lon: number, lat: number, zone: TzZone): boolean {
  const [west, south, east, north] = zone.bounds;
  if (lon < west || lon > east || lat < south || lat > north) return false;
  return pointInRing(lon, lat, zone.outer) && !zone.holes.some((hole) => pointInRing(lon, lat, hole));
}

/**
 * The zone containing a point, or null. Where polygons overlap (disputed areas, and enclaves whose
 * hole was lost in simplification) the smallest wins, being the most specific.
 */
export function zoneAt(lon: number, lat: number, zones: readonly TzZone[]): TzZone | null {
  let best: TzZone | null = null;
  for (const zone of zones) {
    if ((!best || zone.area < best.area) && pointInZone(lon, lat, zone)) best = zone;
  }
  return best;
}

const clocks = new Map<string, Intl.DateTimeFormat | null>();

function clockFor(tzid: string): Intl.DateTimeFormat | null {
  let clock = clocks.get(tzid);
  if (clock === undefined) {
    try {
      clock = new Intl.DateTimeFormat('en-GB', {
        timeZone: tzid,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      clock = null;
    }
    clocks.set(tzid, clock);
  }
  return clock;
}

/** The wall clock in a zone, as if it were UTC, in Unix milliseconds. */
function wallClock(tzid: string, date: Date): number | null {
  const parts = clockFor(tzid)?.formatToParts(date);
  if (!parts) return null;
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'));
}

/** Wall-clock time (HH:MM) in a time zone at the given instant, or null for an unknown zone. */
export function zoneLocalTime(tzid: string, date: Date = new Date()): string | null {
  const wall = wallClock(tzid, date);
  return wall === null ? null : new Date(wall).toISOString().slice(11, 16);
}

/** Minutes a zone is ahead of UTC at the given instant, or null for an unknown zone. */
export function zoneOffsetMinutes(tzid: string, date: Date): number | null {
  const wall = wallClock(tzid, date);
  return wall === null ? null : Math.round(wall / 60_000 - Math.floor(date.getTime() / 60_000));
}
