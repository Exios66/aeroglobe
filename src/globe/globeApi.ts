import { create } from 'zustand';
import type { Flight } from '../types/flight';

/** A camera position over the globe. Angles are degrees, height is metres above the ellipsoid. */
export interface CameraView {
  longitude: number;
  latitude: number;
  height: number;
  /** Compass direction faced; default 0 (north). */
  heading?: number;
  /** -90 looks straight down (the default), 0 looks at the horizon. */
  pitch?: number;
}

/** What the interface may ask of the globe. Every move is instant when reduced motion is on. */
export interface GlobeApi {
  /** Puts the camera exactly there. */
  flyTo(view: CameraView, seconds?: number): void;
  /** Shows a place from above, in the middle of the globe's free area. `height` is for a large one. */
  flyOver(place: Pick<CameraView, 'longitude' | 'latitude' | 'height'>): void;
  flyToFlight(icao24: string): void;
  /** Frames both ends of the flight's route; does nothing when either is unknown. */
  viewRoute(flight: Flight): void;
  home(): void;
  northUp(): void;
  /** Multiplies the camera's height: below 1 zooms in, above 1 zooms out. */
  zoom(factor: number): void;
  currentView(): CameraView | null;
}

interface GlobeApiState {
  api: GlobeApi | null;
  setApi: (api: GlobeApi | null) => void;
}

/** Null until the globe is ready, and in browsers without WebGL. */
export const useGlobeApi = create<GlobeApiState>((set) => ({
  api: null,
  setApi: (api) => set({ api }),
}));
