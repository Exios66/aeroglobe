import type { Viewer } from 'cesium';
import type { FleetState } from '../sim/fleet';
import type { FollowMode } from '../store/uiStore';
import type { GlobeApi } from './globeApi';

/** Owns every camera move the app makes; the visitor's own drags and scrolls always win. */
export interface CameraDirector extends GlobeApi {
  setReducedMotion(reduced: boolean): void;
  setAutoRotate(on: boolean): void;
  /** `slot` is the followed aircraft in the fleet, or -1. */
  setFollow(mode: FollowMode, slot: number): void;
  /** Keeps a followed aircraft framed. Called before each frame, after the fleet is evaluated. */
  update(state: FleetState | null): void;
  destroy(): void;
}

/** `locate` returns where an aircraft is now, for moves that target one. */
export function createCameraDirector(
  _viewer: Viewer,
  _locate: (icao24: string) => { longitude: number; latitude: number; altitudeM: number; headingDeg: number } | null,
): CameraDirector {
  const none = () => undefined;
  return {
    flyTo: none, flyToFlight: none, viewRoute: none, home: none, northUp: none, zoom: none, currentView: () => null,
    setReducedMotion: none, setAutoRotate: none, setFollow: none, update: none, destroy: none,
  };
}
