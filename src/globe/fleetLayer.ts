import { SceneMode, type Cartesian2, type Viewer } from 'cesium';
import type { Theme } from '../hooks/useTheme';
import type { Fleet, FleetState } from '../sim/fleet';
import { toNormal, writeEcef } from '../sim/geodesy';
import type { AltitudePalette } from '../theme/altitude';
import { createDensity } from './fleet/density';
import { createFleetLabels } from './fleet/labels';
import { createLayout, layoutFleet, pickInstance, type LayoutOptions } from './fleet/layout';
import { createFleetDrawing } from './fleet/primitive';
import { createView, updateView } from './fleet/projection';
import type { FrameState, ScenePrimitive } from './fleet/renderer';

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

/** Crowding is regional and changes slowly, so it is measured again only this often. */
const DENSITY_MS = 4000;
/** Parked aircraft are drawn smaller, so an airport's apron does not bury the traffic above it. */
const PARKED_SHARE = 0.6;
const POINTER_REACH_PX = 14;

/** Last observed position of every slot, which is where a projected trail stops being dashed. */
function lastSeenPositions(fleet: Fleet): Float64Array {
  const positions = new Float64Array(fleet.count * 3);
  fleet.flights.forEach((flight, slot) => {
    const point = flight.track?.[flight.track.length - 1];
    const [x, y, z] = toNormal(point?.longitude ?? flight.longitude, point?.latitude ?? flight.latitude);
    writeEcef(positions, slot * 3, x, y, z, point?.altitude ?? flight.baroAltitude ?? 0);
  });
  return positions;
}

/**
 * Aircraft appear three ways, decided per aircraft and per frame from their distance and how
 * crowded the sky around them is: a point of light far away, a plain airframe nearer, and a
 * painted, lit one close up. Sizes are chosen on the CPU so picking and drawing always agree.
 */
export function createFleetLayer(viewer: Viewer): FleetLayer {
  const { scene } = viewer;
  const view = createView();
  const density = createDensity();
  const drawing = createFleetDrawing(view);
  const redraw = () => {
    if (!viewer.isDestroyed()) scene.requestRender();
  };
  const labels = createFleetLabels(redraw);

  let fleet: Fleet | null = null;
  let state: FleetState | null = null;
  let mask: Uint8Array | null = null;
  let layout = createLayout(0);
  let spacing = new Float32Array(0);
  let lastSeen: Float64Array = new Float64Array(0);
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  const options: LayoutOptions = { scale: 1, trails: true, prominence: new Float32Array(0), selected: -1, hovered: -1 };
  let labelsOn = true;
  let theme: Theme = 'night';
  /** The picture no longer matches the layout, for a reason other than the camera. */
  let stale = true;
  let measuredAt = -Infinity;
  let destroyed = false;

  const changed = () => {
    stale = true;
    labels.invalidate();
    redraw();
  };

  const findEmphasised = () => {
    options.selected = selectedId && fleet ? fleet.slotOf(selectedId) : -1;
    options.hovered = hoveredId && fleet ? fleet.slotOf(hoveredId) : -1;
  };

  const primitive: ScenePrimitive = {
    update(frame: FrameState) {
      if (!frame.passes.render || frame.mode !== SceneMode.SCENE3D || !fleet || !state) return;
      const { camera } = frame;
      const { clientWidth, clientHeight } = scene.canvas;
      const moved = updateView(
        view, camera.positionWC, camera.viewMatrix as unknown as ArrayLike<number>,
        camera.frustum.projectionMatrix as unknown as ArrayLike<number>, clientWidth || 1, clientHeight || 1,
      );
      const relayout = moved || stale;
      if (relayout) {
        if (performance.now() - measuredAt > DENSITY_MS) {
          measuredAt = performance.now();
          density.measure(state, mask, spacing);
        }
        layoutFleet(layout, state, view, mask, lastSeen, spacing, options);
        stale = false;
      }
      drawing.draw(primitive, frame, layout, relayout, options.trails, options.selected >= 0);
      labels.update(fleet, state, layout, view.width, view.height, {
        nearby: labelsOn, theme, cameraHeightM: camera.positionCartographic.height,
      });
    },
    isDestroyed: () => destroyed,
    destroy() {
      destroyed = true;
      drawing.release();
    },
  };

  scene.primitives.add(primitive);
  scene.primitives.add(labels.collection);
  const stopWatching = scene.postRender.addEventListener(() => {
    if (!labels.settled) redraw();
  });

  return {
    setFleet(next) {
      if (next === fleet) return;
      fleet = next;
      state = null;
      mask = null;
      labels.clear();
      const count = next?.count ?? 0;
      if (count !== layout.capacity) {
        layout = createLayout(count);
        spacing = new Float32Array(count);
      }
      layout.count = 0;
      options.prominence = Float32Array.from(next?.flights ?? [], (flight) => (flight.onGround ? PARKED_SHARE : 1));
      lastSeen = next ? lastSeenPositions(next) : new Float64Array(0);
      measuredAt = -Infinity;
      findEmphasised();
      changed();
    },
    setVisible(next) {
      if (next === mask) return;
      mask = next && next.length === layout.capacity ? next : null;
      measuredAt = -Infinity;
      changed();
    },
    setSelected(icao24) {
      if (icao24 === selectedId) return;
      selectedId = icao24;
      findEmphasised();
      changed();
    },
    setHovered(icao24) {
      if (icao24 === hoveredId) return;
      hoveredId = icao24;
      findEmphasised();
      changed();
    },
    setStyle(style) {
      options.scale = style.scale;
      options.trails = style.trails;
      labelsOn = style.labels;
      theme = style.theme;
      drawing.setColors(style.palette, style.theme);
      changed();
    },
    update(next) {
      if (next.source.length !== layout.capacity) return;
      state = next;
      stale = true;
      redraw();
    },
    pick(position, radiusPx = POINTER_REACH_PX) {
      const index = fleet && state ? pickInstance(layout, position.x, position.y, radiusPx) : -1;
      return index >= 0 && fleet ? fleet.flights[layout.slots[index]].icao24 : null;
    },
    destroy() {
      if (destroyed) return;
      stopWatching();
      labels.destroy();
      scene.primitives.remove(labels.collection);
      scene.primitives.remove(primitive);
      fleet = null;
      state = null;
    },
  };
}
