import { useCallback, useRef, type KeyboardEvent } from 'react';
import { useGlobeApi, type CameraView } from '../globe/globeApi';
import { DEG, EARTH_RADIUS_M, headingDelta } from '../sim/geodesy';

/** Screen directions, in degrees clockwise from up. */
const DIRECTION: Record<string, number> = { ArrowUp: 0, ArrowRight: 90, ArrowDown: 180, ArrowLeft: 270 };
const ZOOM: Record<string, number> = { '+': 0.6, '=': 0.6, '-': 1 / 0.6, _: 1 / 0.6 };

/** One press moves the view by this share of the camera's height, up to a limit from far out. */
const STEP_OF_HEIGHT = 0.25;
const MAX_STEP_DEG = 20;
const PRESS_S = 0.4;
/** A held key glides at this many steps a second, however often the system repeats it. */
const HELD_STEPS_PER_S = 2;
/** Stops short of the poles, where north has no direction. */
const MAX_LATITUDE = 89;

/** The view `steps` presses of an arrow key away, with the same heading, pitch and height. */
export function pannedView(view: CameraView, key: string, steps = 1): CameraView {
  const degrees = Math.min(MAX_STEP_DEG, (view.height * STEP_OF_HEIGHT) / EARTH_RADIUS_M / DEG) * steps;
  const bearing = ((view.heading ?? 0) + DIRECTION[key]) * DEG;
  const latitude = Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, view.latitude + degrees * Math.cos(bearing)));
  // Meridians close in towards the poles; the floor keeps one press from spinning the globe there.
  const longitude = view.longitude + (degrees * Math.sin(bearing)) / Math.max(0.2, Math.cos(latitude * DEG));
  return { ...view, latitude, longitude: headingDelta(0, longitude) };
}

/** Moves the camera with the arrow keys, plus and minus, for the element that holds the globe. */
export function useGlobeKeys(onMove: () => void) {
  const last = useRef<{ at: number; to: CameraView | null }>({ at: -Infinity, to: null });
  return useCallback((event: KeyboardEvent) => {
    const { api } = useGlobeApi.getState();
    if (!api || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, repeat } = event;
    if (!(key in DIRECTION) && !(key in ZOOM)) return;
    event.preventDefault();
    const now = performance.now();
    const since = (now - last.current.at) / 1000;
    if (key in ZOOM) {
      if (repeat && since < PRESS_S) return;
      api.zoom(ZOOM[key]);
      last.current = { at: now, to: null };
    } else {
      // Quick presses add up: each one starts from where the one before is heading.
      const from = (!repeat && since < PRESS_S && last.current.to) || api.currentView();
      if (!from) return;
      const to = pannedView(from, key, repeat ? Math.min(since, 0.1) * HELD_STEPS_PER_S : 1);
      api.flyTo(to, repeat ? 0 : PRESS_S);
      last.current = { at: now, to };
    }
    onMove();
  }, [onMove]);
}
