import type { Viewer } from 'cesium';
import type { Theme } from '../hooks/useTheme';

/** Raised great-circle arcs for logged flights. They mark memories, not flown tracks. */
export interface LogbookArcs {
  show(
    entries: { id: string; depIcao: string | null; arrIcao: string | null }[],
    coordinates: (icao: string) => [longitude: number, latitude: number] | undefined,
  ): void;
  setTheme(theme: Theme): void;
  destroy(): void;
}

export function createLogbookArcs(_viewer: Viewer): LogbookArcs {
  return { show: () => undefined, setTheme: () => undefined, destroy: () => undefined };
}
