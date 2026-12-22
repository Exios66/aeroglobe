import type { Cartesian2, Viewer } from 'cesium';
import type { Fleet, FleetState } from '../sim/fleet';
import type { AltitudePalette } from '../theme/altitude';
import type { Theme } from '../hooks/useTheme';

export interface FleetStyle {
  palette: AltitudePalette;
  /** Size multiplier from the Display panel. */
  scale: number;
  trails: boolean;
  labels: boolean;
  theme: Theme;
}

/** Draws every aircraft, with its trail, in a constant number of draw calls. */
export interface FleetLayer {
  setFleet(fleet: Fleet | null): void;
  /** One byte per fleet slot, 1 to draw; null draws all. The selected aircraft always draws. */
  setVisible(mask: Uint8Array | null): void;
  setSelected(icao24: string | null): void;
  setHovered(icao24: string | null): void;
  setStyle(style: FleetStyle): void;
  /** Uploads one evaluated instant. Called before each frame in which something moved. */
  update(state: FleetState): void;
  /** The aircraft drawn nearest a window position, within a finger's or pointer's reach. */
  pick(position: Cartesian2, radiusPx?: number): string | null;
  destroy(): void;
}

export function createFleetLayer(_viewer: Viewer): FleetLayer {
  const none = () => undefined;
  return { setFleet: none, setVisible: none, setSelected: none, setHovered: none, setStyle: none, update: none, pick: () => null, destroy: none };
}
