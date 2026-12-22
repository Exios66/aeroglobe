import { HIDDEN, PROJECTED, type FleetState } from '../../sim/fleet';
import { ALTITUDE_MAX_FT } from '../../theme/altitude';
import { behindHorizon, depthOf, windowX, windowY, type View } from './projection';

/**
 * One aircraft in the instance buffer:
 *   0–2 position relative to the camera, 3 altitude as a fraction of the colour scale
 *   4–6 trail end relative to the aircraft, 7 fraction of the trail that was projected
 *   8–10 heading, pitch and bank in radians, 11 opacity
 *   12 length in metres, 13 length in pixels, 14 share drawn as an airframe rather than a point,
 *   15 emphasis (0 none, 1 hovered, 2 selected) plus how uncrowded it is, from 0 to below 1
 */
export const INSTANCE_FLOATS = 16;

/** Nose to tail of the aircraft every airframe is drawn as. */
export const AIRCRAFT_LENGTH_M = 52;

const RAD = Math.PI / 180;
const FT_PER_M = 3.280839895;

/** On-screen length runs from the whole-globe size to the close-up size, evenly per doubling of distance. */
const FAR_LOG2 = Math.log2(16_000_000);
const NEAR_LOG2 = Math.log2(10_000);
const FAR_PX = 5.5;
const NEAR_PX = 44;
/** Crowded aircraft shrink towards this share of their size. */
const CROWDED_SHARE = 0.5;
/** Parked aircraft are drawn smaller, so an airport's apron does not bury the traffic above it. */
const PARKED_SHARE = 0.6;
const HOVERED_SCALE = 1.25;
const SELECTED_SCALE = 1.5;
const SELECTED_MIN_PX = 17;
/** Points turn into airframes over this range of lengths. */
const MESH_FROM_PX = 5.5;
const MESH_FULL_PX = 8.5;
/** Airframes at least this long get the detailed model. */
const DETAIL_PX = 44;
const OFFSCREEN_MARGIN_PX = 48;
const MAX_TRAIL_MARGIN_PX = 4000;

const NOT_DRAWN = 0;
const EMPHASISED = 1;
const DETAILED = 2;
const DISTANT = 3;
const POINT = 4;

export interface LayoutOptions {
  /** Size multiplier from the Display panel. */
  scale: number;
  trails: boolean;
  selected: number;
  hovered: number;
}

/** The aircraft on screen, in drawing order: emphasised, detailed, distant airframes, then points. */
export interface Layout {
  readonly capacity: number;
  instances: Float32Array;
  /** Fleet slot of each instance. */
  slots: Uint32Array;
  windowX: Float32Array;
  windowY: Float32Array;
  lengthPx: Float32Array;
  /** Distance ahead of the camera in metres. */
  depth: Float32Array;
  count: number;
  /** Instances that need the detailed airframe, counted from the first. */
  detailed: number;
  /** Instances that show any airframe at all, counted from the first. */
  airframes: number;
  emphasised: number;
}

/** Working arrays indexed by slot, sized with the layout. */
interface Scratch {
  group: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  depth: Float32Array;
  length: Float32Array;
  room: Float32Array;
}

const scratchOf = new WeakMap<Layout, Scratch>();

export function createLayout(capacity: number): Layout {
  const layout: Layout = {
    capacity,
    instances: new Float32Array(capacity * INSTANCE_FLOATS),
    slots: new Uint32Array(capacity),
    windowX: new Float32Array(capacity),
    windowY: new Float32Array(capacity),
    lengthPx: new Float32Array(capacity),
    depth: new Float32Array(capacity),
    count: 0,
    detailed: 0,
    airframes: 0,
    emphasised: 0,
  };
  scratchOf.set(layout, {
    group: new Uint8Array(capacity),
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    depth: new Float32Array(capacity),
    length: new Float32Array(capacity),
    room: new Float32Array(capacity),
  });
  return layout;
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** On-screen length for an aircraft this far away, before crowding. */
export function preferredLengthPx(distanceM: number): number {
  const near = (FAR_LOG2 - Math.log2(Math.max(1, distanceM))) / (FAR_LOG2 - NEAR_LOG2);
  return FAR_PX + (NEAR_PX - FAR_PX) * Math.max(0, Math.min(1, near));
}

/** Drawn length: the larger of a readable size and the true one, without a corner where they meet. */
export function drawnLengthPx(readablePx: number, truePx: number): number {
  const a = readablePx * readablePx;
  const b = truePx * truePx;
  return Math.sqrt(Math.sqrt(a * a + b * b));
}

const offsets = new Uint32Array(5);

/**
 * Places every aircraft for one frame: drops what is hidden, filtered, off screen or behind the
 * Earth, sizes the rest, and packs them for the GPU. Allocates nothing.
 *
 * `lastSeen` holds each slot's last observed position; `spacing` its typical distance to others.
 */
export function layoutFleet(
  layout: Layout,
  state: FleetState,
  view: View,
  mask: Uint8Array | null,
  lastSeen: Float64Array,
  spacing: Float32Array,
  options: LayoutOptions,
): void {
  const { group, x: screenX, y: screenY, depth: depths, length, room } = scratchOf.get(layout) as Scratch;
  const { position, tail, source } = state;
  const { selected, hovered } = options;
  offsets.fill(0);

  for (let slot = 0; slot < layout.capacity; slot++) {
    group[slot] = NOT_DRAWN;
    if (source[slot] === HIDDEN || (mask && !mask[slot] && slot !== selected)) continue;
    const at = slot * 3;
    const dx = position[at] - view.x;
    const dy = position[at + 1] - view.y;
    const dz = position[at + 2] - view.z;
    const depth = depthOf(view, dx, dy, dz);
    if (depth <= 0.1 || behindHorizon(view, dx, dy, dz)) continue;

    const pixels = view.pixelsPerMetre / depth;
    const preferred = preferredLengthPx(Math.sqrt(dx * dx + dy * dy + dz * dz)) * options.scale;
    const uncrowded = smoothstep(0.25, 1.35, (spacing[slot] * pixels) / preferred);
    let readable = preferred * (state.onGround[slot] ? PARKED_SHARE : 1) * (CROWDED_SHARE + (1 - CROWDED_SHARE) * uncrowded);
    if (slot === selected) readable = Math.max(SELECTED_MIN_PX * options.scale, readable * SELECTED_SCALE);
    else if (slot === hovered) readable = Math.max(SELECTED_MIN_PX * 0.7 * options.scale, readable * HOVERED_SCALE);
    const px = drawnLengthPx(readable, AIRCRAFT_LENGTH_M * pixels);

    let margin = OFFSCREEN_MARGIN_PX + px;
    if (options.trails) {
      const trail = Math.abs(tail[at] - position[at]) + Math.abs(tail[at + 1] - position[at + 1]) + Math.abs(tail[at + 2] - position[at + 2]);
      margin += Math.min(MAX_TRAIL_MARGIN_PX, trail * pixels);
    }
    const x = windowX(view, dx, dy, dz, depth);
    const y = windowY(view, dx, dy, dz, depth);
    if (x < -margin || y < -margin || x > view.width + margin || y > view.height + margin) continue;

    screenX[slot] = x;
    screenY[slot] = y;
    depths[slot] = depth;
    length[slot] = px;
    room[slot] = uncrowded;
    let kind = POINT;
    if (slot === selected || slot === hovered) kind = EMPHASISED;
    else if (px >= DETAIL_PX * 1.02 * Math.max(1, options.scale)) kind = DETAILED;
    else if (px > MESH_FROM_PX) kind = DISTANT;
    group[slot] = kind;
    offsets[kind]++;
  }

  layout.emphasised = offsets[EMPHASISED];
  layout.detailed = layout.emphasised + offsets[DETAILED];
  layout.airframes = layout.detailed + offsets[DISTANT];
  layout.count = layout.airframes + offsets[POINT];
  offsets[POINT] = layout.airframes;
  offsets[DISTANT] = layout.detailed;
  offsets[DETAILED] = layout.emphasised;
  // The selected aircraft comes first: the ring is drawn around instance zero.
  const selectedDrawn = selected >= 0 && selected < layout.capacity && group[selected] !== NOT_DRAWN;
  offsets[EMPHASISED] = selectedDrawn ? 1 : 0;

  const { instances } = layout;
  for (let slot = 0; slot < layout.capacity; slot++) {
    const kind = group[slot];
    if (kind === NOT_DRAWN) continue;
    const index = slot === selected ? 0 : offsets[kind]++;
    const at = slot * 3;
    const px = length[slot];
    layout.slots[index] = slot;
    layout.windowX[index] = screenX[slot];
    layout.windowY[index] = screenY[slot];
    layout.lengthPx[index] = px;
    layout.depth[index] = depths[slot];

    const out = index * INSTANCE_FLOATS;
    const x = position[at];
    const y = position[at + 1];
    const z = position[at + 2];
    instances[out] = x - view.x;
    instances[out + 1] = y - view.y;
    instances[out + 2] = z - view.z;
    instances[out + 3] = Math.max(0, Math.min(1, (state.altitudeM[slot] * FT_PER_M) / ALTITUDE_MAX_FT));
    const tx = tail[at] - x;
    const ty = tail[at + 1] - y;
    const tz = tail[at + 2] - z;
    instances[out + 4] = tx;
    instances[out + 5] = ty;
    instances[out + 6] = tz;
    let projectedShare = 0;
    if (source[slot] === PROJECTED) {
      const flown = Math.sqrt((lastSeen[at] - x) ** 2 + (lastSeen[at + 1] - y) ** 2 + (lastSeen[at + 2] - z) ** 2);
      projectedShare = Math.min(1, flown / (Math.sqrt(tx * tx + ty * ty + tz * tz) + 1));
    }
    instances[out + 7] = projectedShare;
    instances[out + 8] = state.headingDeg[slot] * RAD;
    instances[out + 9] = state.pitchDeg[slot] * RAD;
    instances[out + 10] = state.bankDeg[slot] * RAD;
    instances[out + 11] = source[slot] === PROJECTED ? state.certainty[slot] : 1;
    instances[out + 12] = (px * depths[slot]) / view.pixelsPerMetre;
    instances[out + 13] = px;
    instances[out + 14] = smoothstep(MESH_FROM_PX, MESH_FULL_PX, px);
    instances[out + 15] = (slot === selected ? 2 : slot === hovered ? 1 : 0) + room[slot] * 0.99;
  }
}

/** Index of the drawn aircraft nearest a window position, or -1. Large aircraft are hit anywhere on their body. */
export function pickInstance(layout: Layout, x: number, y: number, radiusPx: number): number {
  let best = -1;
  let bestDistance = radiusPx;
  for (let index = 0; index < layout.count; index++) {
    const dx = layout.windowX[index] - x;
    const dy = layout.windowY[index] - y;
    // Distance to the airframe rather than to its middle, once that is larger than the pointer's reach.
    const distance = Math.max(0, Math.sqrt(dx * dx + dy * dy) - Math.max(0, layout.lengthPx[index] / 2 - radiusPx));
    if (distance < bestDistance || (distance === bestDistance && best >= 0 && layout.depth[index] < layout.depth[best])) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}
