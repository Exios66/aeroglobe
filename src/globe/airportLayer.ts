import type { Viewer } from 'cesium';
import type { AirportRow } from '../services/staticData';
import type { Theme } from '../hooks/useTheme';

/** Airport marks and IATA codes, thinned by zoom so the busiest fields appear first. */
export interface AirportLayer {
  setAirports(airports: Map<string, AirportRow>): void;
  setShown(shown: boolean): void;
  setTheme(theme: Theme): void;
  destroy(): void;
}

export function createAirportLayer(_viewer: Viewer): AirportLayer {
  return { setAirports: () => undefined, setShown: () => undefined, setTheme: () => undefined, destroy: () => undefined };
}
