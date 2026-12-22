import type { Viewer } from 'cesium';
import type { Fleet } from '../sim/fleet';
import type { AltitudePalette } from '../theme/altitude';
import type { Theme } from '../hooks/useTheme';
import type { Flight } from '../types/flight';

export interface SelectionOptions {
  palette: AltitudePalette;
  theme: Theme;
  /** Draw where dead reckoning carries the aircraft after its last observation. */
  project: boolean;
}

/** The selected aircraft's recorded path, projected path and route between known airports. */
export interface SelectionLayer {
  show(flight: Flight | null, fleet: Fleet | null, options: SelectionOptions): void;
  destroy(): void;
}

export function createSelectionLayer(_viewer: Viewer): SelectionLayer {
  return { show: () => undefined, destroy: () => undefined };
}
