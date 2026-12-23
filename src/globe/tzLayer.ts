import {
  Cartesian3,
  Color,
  Cartographic,
  ImageryLayer,
  JulianDate,
  Material,
  Math as CesiumMath,
  PolylineCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type Cartesian2,
  type Viewer,
} from 'cesium';
import { feature } from 'topojson-client';
import type { MultiPolygon, Polygon } from 'geojson';
import type { GeometryCollection, GeometryObject, Topology } from 'topojson-specification';
import { dataBaseUrl } from '../services/staticData';
import { greatCirclePoints, haversineDistance } from '../utils/geo';
import type { Theme } from '../hooks/useTheme';
import { LIT_OVERLAY, PLAIN } from './environment';
import { zoneAt, zoneLocalTime, zoneOffsetMinutes, zonesFromTopo, type TopoJson, type TzZone } from './topojson';
import { VectorTileProvider, meshPaths, shapesFromGeometry, type VectorLayer, type VectorPath, type VectorShape } from './vectorTiles';

export interface TzHover {
  tzid: string;
  /** Wall-clock time in that zone at the globe's current time, HH:MM. */
  local: string;
}

/** Time-zone polygons, a readout for the zone under the pointer, and gates where a route crosses. */
export interface TzLayer {
  /** Resolves to how many zone boundaries the route crosses; 0 when hidden or unknown. */
  show(shown: boolean, origin?: [number, number], destination?: [number, number]): Promise<number>;
  setTheme(theme: Theme): void;
  destroy(): void;
}

interface ZoneData {
  /** Polygons for lookups. */
  zones: TzZone[];
  shapes: { tzid: string; shapes: VectorShape[] }[];
  /** Paths of the boundaries that `keep` accepts, given the zone names on either side. */
  boundaries(keep: (a: string, b: string) => boolean): VectorPath[];
}

const nameOf = (object: GeometryObject) => (object.properties as { tzid?: string } | undefined)?.tzid ?? '';

function readZones(raw: unknown): ZoneData {
  const topology = raw as Topology;
  const object = topology.objects.timezones as GeometryCollection<{ tzid: string }>;
  return {
    zones: zonesFromTopo(raw as TopoJson),
    shapes: feature(topology, object).features.map((item) => ({
      tzid: item.properties.tzid,
      shapes: shapesFromGeometry(item.geometry as Polygon | MultiPolygon),
    })),
    boundaries: (keep) => meshPaths(topology, object, (a, b) => a !== b && keep(nameOf(a), nameOf(b))),
  };
}

let zoneData: Promise<ZoneData> | undefined;

async function fetchZones(): Promise<ZoneData> {
  const urls = [
    `${import.meta.env.BASE_URL}geo/timezones.topo.json`,
    `${dataBaseUrl(import.meta.env)}ref/timezones.topo.json`,
  ];
  let failure: unknown;
  for (const url of urls) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Time zones failed to load (${response.status})`);
      return readZones(await response.json());
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** Loads the zones once; a failed load can be tried again. */
function loadZones(): Promise<ZoneData> {
  zoneData ??= fetchZones().catch((error: unknown) => {
    zoneData = undefined;
    throw error;
  });
  return zoneData;
}

interface ZoneInk {
  /** Fills for whole-hour zones, alternating, and for zones a fraction of an hour off. */
  even: string;
  odd: string;
  fraction: string;
  /** Where clocks change, and where only the zone's name does. */
  change: string;
  same: string;
  gate: Color;
}

const INK: Record<Theme, ZoneInk> = {
  night: {
    even: 'rgb(143 141 255 / 0.05)',
    odd: 'rgb(143 214 255 / 0.17)',
    fraction: 'rgb(255 193 94 / 0.2)',
    change: 'rgb(214 226 255 / 0.7)',
    same: 'rgb(214 226 255 / 0.16)',
    gate: Color.fromCssColorString('#ffc15e'),
  },
  day: {
    even: 'rgb(36 52 148 / 0.03)',
    odd: 'rgb(36 52 148 / 0.16)',
    fraction: 'rgb(178 98 0 / 0.2)',
    change: 'rgb(28 40 116 / 0.75)',
    same: 'rgb(28 40 116 / 0.18)',
    gate: Color.fromCssColorString('#943f00'),
  },
};

function zoneLayers(data: ZoneData, offsets: Map<string, number>, ink: ZoneInk): VectorLayer[] {
  const fills = { even: [] as VectorShape[], odd: [] as VectorShape[], fraction: [] as VectorShape[] };
  for (const { tzid, shapes } of data.shapes) {
    const offset = offsets.get(tzid) ?? 0;
    const group = offset % 60 !== 0 ? 'fraction' : (offset / 60) % 2 === 0 ? 'even' : 'odd';
    fills[group].push(...shapes);
  }
  const differs = (a: string, b: string) => offsets.get(a) !== offsets.get(b);
  return [
    { kind: 'fill', shapes: fills.even, color: ink.even },
    { kind: 'fill', shapes: fills.odd, color: ink.odd },
    { kind: 'fill', shapes: fills.fraction, color: ink.fraction },
    { kind: 'line', paths: data.boundaries((a, b) => !differs(a, b)), color: ink.same, width: 1.2 },
    { kind: 'line', paths: data.boundaries(differs), color: ink.change, width: 1.9 },
  ];
}

/** How often the pointer is looked up, and how often the clock is checked while it rests. */
const HOVER_MS = 60;
const CLOCK_MS = 500;
/** Height of a gate, in metres: just over the tops of the airways. */
const GATE_HEIGHT_M = 16_000;

/** The two posts and bar of a gate across the route at `position`, heading towards `next`. */
function gateOutline(position: [number, number], next: [number, number], halfWidthKm: number): Cartesian3[] {
  const [lon, lat] = position;
  const shrink = Math.max(0.05, Math.cos(CesiumMath.toRadians(lat)));
  const east = CesiumMath.negativePiToPi(CesiumMath.toRadians(next[0] - lon)) * shrink;
  const north = CesiumMath.toRadians(next[1] - lat);
  const length = Math.hypot(east, north) || 1;
  const reach = halfWidthKm / 111.2;
  const dLon = (-north / length) * (reach / shrink);
  const dLat = (east / length) * reach;
  const corner = (side: 1 | -1, height: number) => (
    Cartesian3.fromDegrees(lon + side * dLon, CesiumMath.clamp(lat + side * dLat, -90, 90), height)
  );
  return [corner(1, 0), corner(1, GATE_HEIGHT_M), corner(-1, GATE_HEIGHT_M), corner(-1, 0)];
}

export function createTzLayer(viewer: Viewer, onHover: (hover: TzHover | null) => void): TzLayer {
  const { scene } = viewer;
  const { imageryLayers, ellipsoid } = scene.globe;
  const gates = scene.primitives.add(new PolylineCollection()) as PolylineCollection;
  let theme: Theme = 'night';
  let data: ZoneData | null = null;
  let layer: ImageryLayer | null = null;
  let provider: VectorTileProvider | null = null;
  /** What the layer was drawn from: the theme and every zone's offset at the time. */
  let drawnKey = '';
  let request = 0;
  let visible = false;
  let destroyed = false;
  let pointer: [number, number] | null = null;
  let hoverKey = '';

  const now = () => JulianDate.toDate(viewer.clock.currentTime);

  const report = () => {
    const zone = pointer && data && visible ? zoneAt(pointer[0], pointer[1], data.zones) : null;
    const local = zone && zoneLocalTime(zone.tzid, now());
    const hover = zone && local ? { tzid: zone.tzid, local } : null;
    const key = hover ? `${hover.tzid} ${hover.local}` : '';
    if (key === hoverKey) return;
    hoverKey = key;
    onHover(hover);
  };

  const discard = () => {
    provider?.cancel();
    if (layer) imageryLayers.remove(layer, true);
    layer = null;
    provider = null;
    drawnKey = '';
  };

  /** Draws the zones as they stand at the clock's date; summer time moves the boundaries. */
  const draw = () => {
    if (!data) return;
    const at = now();
    const offsets = new Map(data.shapes.map(({ tzid }) => [tzid, zoneOffsetMinutes(tzid, at) ?? 0]));
    const key = `${theme} ${[...offsets.values()].join()}`;
    if (key === drawnKey) return;
    discard();
    drawnKey = key;
    provider = new VectorTileProvider({
      layers: zoneLayers(data, offsets, INK[theme]),
      maximumLevel: 9,
      onTile: () => scene.requestRender(),
    });
    layer = new ImageryLayer(provider.asImagery());
    imageryLayers.add(layer);
  };

  const track = (position: Cartesian2) => {
    const cartesian = viewer.camera.pickEllipsoid(position, ellipsoid);
    const place = cartesian && Cartographic.fromCartesian(cartesian, ellipsoid);
    pointer = place ? [CesiumMath.toDegrees(place.longitude), CesiumMath.toDegrees(place.latitude)] : null;
    report();
  };

  const handler = new ScreenSpaceEventHandler(scene.canvas);
  let lastMove = 0;
  handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
    if (!visible || performance.now() - lastMove < HOVER_MS) return;
    lastMove = performance.now();
    track(movement.endPosition);
  }, ScreenSpaceEventType.MOUSE_MOVE);
  // Touch screens have no hover: a tap asks for the zone instead.
  handler.setInputAction((event: { position: Cartesian2 }) => {
    if (visible) track(event.position);
  }, ScreenSpaceEventType.LEFT_CLICK);

  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    pointer = null;
    report();
  };
  scene.canvas.addEventListener('pointerleave', leave);

  let lastCheck = 0;
  let checkedDay = '';
  const removeTick = viewer.clock.onTick.addEventListener(() => {
    if (!visible || performance.now() - lastCheck < CLOCK_MS) return;
    lastCheck = performance.now();
    if (pointer) report();
    const day = now().toISOString().slice(0, 10);
    if (day === checkedDay) return;
    checkedDay = day;
    draw();
  });

  // The globe's lighting is a setting this layer is not told about, so it is read as frames are drawn.
  const removeRender = scene.preRender.addEventListener(() => {
    if (layer) Object.assign(layer, scene.globe.enableLighting ? LIT_OVERLAY : PLAIN, { show: visible });
  });

  return {
    async show(shown, origin, destination) {
      const mine = ++request;
      visible = shown;
      gates.removeAll();
      if (!shown) {
        pointer = null;
        report();
        scene.requestRender();
        return 0;
      }
      try {
        data ??= await loadZones();
      } catch (error) {
        console.warn('Time zones are unavailable.', error);
        return 0;
      }
      if (destroyed || mine !== request) return 0;
      draw();
      report();
      const crossings = tzBoundaryCrossings(origin, destination, data.zones, undefined, now());
      if (origin && destination) {
        const halfWidthKm = CesiumMath.clamp(haversineDistance(origin, destination) * 0.012, 20, 90);
        for (const crossing of crossings) {
          const [, ahead] = greatCirclePoints(crossing, destination, 64);
          gates.add({
            positions: gateOutline(crossing, ahead, halfWidthKm),
            width: 2.5,
            material: Material.fromType('Color', { color: INK[theme].gate }),
          });
        }
      }
      scene.requestRender();
      return crossings.length;
    },
    setTheme(next) {
      if (next === theme) return;
      theme = next;
      for (let i = 0; i < gates.length; i++) gates.get(i).material = Material.fromType('Color', { color: INK[theme].gate });
      if (visible) draw();
      else discard();
      scene.requestRender();
    },
    destroy() {
      destroyed = true;
      visible = false;
      handler.destroy();
      removeTick();
      removeRender();
      scene.canvas.removeEventListener('pointerleave', leave);
      discard();
      scene.primitives.remove(gates);
    },
  };
}

/** Longest stretch of route between samples, in kilometres. */
const SAMPLE_KM = 40;

/**
 * Positions where a great-circle route passes into a time zone whose clocks differ at `at`. Zones
 * that differ only in name are not crossings, and a stretch in no zone does not reset the count.
 */
export function tzBoundaryCrossings(
  origin: [number, number] | undefined,
  destination: [number, number] | undefined,
  zones: TzZone[],
  samples?: number,
  at: Date = new Date(),
): [number, number][] {
  if (!origin || !destination || zones.length === 0) return [];
  const count = samples ?? Math.max(96, Math.ceil(haversineDistance(origin, destination) / SAMPLE_KM));
  const points = greatCirclePoints(origin, destination, count);
  const offsetAt = ([lon, lat]: [number, number]) => {
    const zone = zoneAt(lon, lat, zones);
    return zone && zoneOffsetMinutes(zone.tzid, at);
  };
  const crossings: [number, number][] = [];
  let known = offsetAt(points[0]);
  for (let index = 1; index < points.length; index++) {
    const offset = offsetAt(points[index]);
    if (offset === null) continue;
    if (known !== null && offset !== known) {
      let before = points[index - 1];
      let after = points[index];
      for (let step = 0; step < 6; step++) {
        const [, half] = greatCirclePoints(before, after, 3);
        if (offsetAt(half) === offset) after = half;
        else before = half;
      }
      crossings.push(after);
    }
    known = offset;
  }
  return crossings;
}
