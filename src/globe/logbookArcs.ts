import { Cartesian3, Color, PointPrimitiveCollection, type Primitive, type Viewer } from 'cesium';
import { distanceM, toNormal } from '../sim/geodesy';
import type { Theme } from '../hooks/useTheme';
import { greatCirclePoints } from '../utils/geo';
import { pointAt } from './cameraPath';
import { createLines, GLOBE_INK } from './globeLines';

/** Raised great-circle arcs for logged flights. They mark memories, not flown tracks. */
export interface LogbookArcs {
  show(
    entries: { id: string; depIcao: string | null; arrIcao: string | null }[],
    coordinates: (icao: string) => [longitude: number, latitude: number] | undefined,
  ): void;
  setTheme(theme: Theme): void;
  destroy(): void;
}

export interface LoggedRoute {
  from: [number, number];
  to: [number, number];
  /** How many logged flights took it, in either direction. */
  flights: number;
}

const ARC_POINTS = 72;
/** Arcs rise with distance, up to this height, so long and short routes separate. */
const MAX_RISE_M = 900_000;

/** One route for each pair of airports, whichever way it was flown. Entries without both ends are left out. */
export function loggedRoutes(
  entries: Parameters<LogbookArcs['show']>[0],
  coordinates: Parameters<LogbookArcs['show']>[1],
): LoggedRoute[] {
  const routes = new Map<string, LoggedRoute>();
  for (const { depIcao, arrIcao } of entries) {
    if (!depIcao || !arrIcao || depIcao === arrIcao) continue;
    const key = [depIcao, arrIcao].sort().join();
    const known = routes.get(key);
    if (known) {
      known.flights++;
      continue;
    }
    const from = coordinates(depIcao);
    const to = coordinates(arrIcao);
    if (from && to) routes.set(key, { from, to, flights: 1 });
  }
  return [...routes.values()];
}

function arcPositions({ from, to }: LoggedRoute): Cartesian3[] {
  const rise = Math.min(MAX_RISE_M, distanceM(from, to) * 0.13);
  return greatCirclePoints(from, to, ARC_POINTS).map(([longitude, latitude], i) =>
    pointAt(toNormal(longitude, latitude), Math.sin((Math.PI * i) / (ARC_POINTS - 1)) * rise));
}

export function createLogbookArcs(viewer: Viewer): LogbookArcs {
  const { primitives } = viewer.scene;
  let theme: Theme = 'night';
  let routes: LoggedRoute[] = [];
  let shown = '';
  let arcs: Primitive | null = null;
  let ends: PointPrimitiveCollection | null = null;

  const clear = () => {
    if (arcs) primitives.remove(arcs);
    if (ends) primitives.remove(ends);
    arcs = ends = null;
  };

  const draw = () => {
    clear();
    if (routes.length) {
      const ink = GLOBE_INK[theme];
      const color = Color.fromCssColorString(ink.accent);
      const halo = Color.fromCssColorString(ink.halo);
      arcs = createLines(routes.map((route) => ({
        positions: arcPositions(route),
        colors: color.withAlpha(0.9),
        width: 1.6 + Math.min(4, route.flights - 1) * 0.6,
      })), 'faded');
      if (arcs) primitives.add(arcs);
      ends = new PointPrimitiveCollection();
      const airports = new Map(routes.flatMap(({ from, to }) => [from, to]).map((place) => [place.join(), place]));
      for (const place of airports.values()) {
        ends.add({
          position: pointAt(toNormal(...place), 0),
          pixelSize: 5,
          color,
          outlineColor: halo.withAlpha(0.7),
          outlineWidth: 2,
        });
      }
      primitives.add(ends);
    }
    viewer.scene.requestRender();
  };

  return {
    show(entries, coordinates) {
      const next = loggedRoutes(entries, coordinates);
      const key = JSON.stringify(next);
      if (key === shown) return;
      shown = key;
      routes = next;
      draw();
    },
    setTheme(next) {
      if (next === theme) return;
      theme = next;
      if (routes.length) draw();
    },
    destroy() {
      routes = [];
      if (!viewer.isDestroyed()) clear();
    },
  };
}
