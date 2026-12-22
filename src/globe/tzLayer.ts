import type { Viewer } from 'cesium';
import { greatCirclePoints } from '../utils/geo';
import type { Theme } from '../hooks/useTheme';
import { zoneAt, type TzZone } from './topojson';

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

export function createTzLayer(_viewer: Viewer, _onHover: (hover: TzHover | null) => void): TzLayer {
  return { show: () => Promise.resolve(0), setTheme: () => undefined, destroy: () => undefined };
}

/** Positions where a great-circle route passes from one time zone to another. */
export function tzBoundaryCrossings(
  origin: [number, number] | undefined,
  destination: [number, number] | undefined,
  zones: TzZone[],
  samples = 96,
): [number, number][] {
  if (!origin || !destination || zones.length === 0) return [];
  const points = greatCirclePoints(origin, destination, samples);
  const crossings: [number, number][] = [];
  let previousTzid = zoneAt(points[0][0], points[0][1], zones)?.tzid ?? null;
  for (let index = 1; index < points.length; index++) {
    const [lon, lat] = points[index];
    const currentTzid = zoneAt(lon, lat, zones)?.tzid ?? null;
    if (currentTzid && previousTzid && currentTzid !== previousTzid) {
      crossings.push([lon, lat]);
    }
    previousTzid = currentTzid;
  }
  return crossings;
}
