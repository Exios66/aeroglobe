import {
  BillboardCollection, BlendOption, Cartesian2, Cartesian3, HorizontalOrigin, PrimitiveCollection, VerticalOrigin, type Billboard,
} from 'cesium';
import type { Theme } from '../../hooks/useTheme';
import type { Fleet, FleetState } from '../../sim/fleet';
import { GLOBE_INK, textImage, whenFontReady } from '../globeLines';
import type { TextBoard } from '../textBoard';
import { placeBox } from './declutter';
import type { Layout } from './layout';
import { behindHorizon, depthOf, windowX, windowY, type View } from './projection';

const MAX_LABELS = 62;
/** A texture atlas never lets go of an image, so after this many names it is replaced by an empty one. */
const MAX_IMAGES = 800;
/** Neighbours tried for a label, nearest first; crowding turns many of them down. */
const MAX_CANDIDATES = 160;
const MAX_CAMERA_HEIGHT_M = 1_200_000;
/** Looking towards the horizon, names further off than this would pile up along it. */
const labelReachM = (cameraHeightM: number) => 90_000 + cameraHeightM * 2.5;
/** The choice of labels settles at this pace; their positions follow every frame. */
const CHOOSE_MS = 250;
const FONT = "13px B612, 'Segoe UI', sans-serif";
const FONT_EMPHASISED = "bold 14px B612, 'Segoe UI', sans-serif";
/** Clear space at each side of an image made by `textImage`. */
const IMAGE_MARGIN_PX = 4;
const CHARACTER_PX = 8.6;
const LINE_PX = 22;
/** Aircraft hidden by the Earth are never chosen, so labels need no depth test of their own. */
const LABEL = {
  position: Cartesian3.ZERO,
  scale: 0.5,
  horizontalOrigin: HorizontalOrigin.LEFT,
  verticalOrigin: VerticalOrigin.CENTER,
  disableDepthTestDistance: Number.POSITIVE_INFINITY,
};
/** Names have to move this far before the texts that make room for them are chosen again. */
const SHIFT_PX = 1.5;
/** Labels already on screen count as nearer, so two aircraft do not trade places every moment. */
const KEEP_BIAS = 0.75;

const INK: Record<Theme, { fill: string; strong: string }> = {
  night: { fill: '#d5defa', strong: '#ffffff' },
  day: { fill: '#141d4a', strong: '#0b1130' },
};

export interface LabelOptions {
  /** Name the nearest aircraft too, not only the selected and hovered ones. */
  nearby: boolean;
  theme: Theme;
  cameraHeightM: number;
}

/** What to call an aircraft on the globe: its callsign, or its transponder address when it sends none. */
export function labelText(flight: { callsign: string | null; icao24: string }): string {
  return flight.callsign?.trim() || flight.icao24.toUpperCase();
}

/** Names beside aircraft. `collection` belongs to the scene, which also destroys it. */
export function createFleetLabels(board: TextBoard, onReady: () => void) {
  const collection = new PrimitiveCollection();
  const newTexts = (): BillboardCollection => collection.add(new BillboardCollection({ blendOption: BlendOption.TRANSLUCENT }));
  let texts = newTexts();
  let pool: Billboard[] = [];
  /** Every image in the atlas of `texts`. */
  const images = new Set<string>();
  const slots = new Int32Array(MAX_LABELS).fill(-1);
  const wanted = new Int32Array(MAX_LABELS);
  /** Layout index behind each wanted slot. */
  const wantedIndex = new Int32Array(MAX_LABELS);
  const near = new Int32Array(MAX_CANDIDATES);
  const nearDepth = new Float64Array(MAX_CANDIDATES);
  const { boxes } = board;
  /** The boxes as last announced on the board. */
  const announced = new Float32Array(boxes.edges.length);
  let pinned = board.pinned;
  const position = new Cartesian3();
  const offset = new Cartesian2();
  let chosenAt = -Infinity;
  let fontReady = false;
  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  whenFontReady([FONT, FONT_EMPHASISED], () => {
    if (destroyed) return;
    fontReady = true;
    onReady();
  });

  /** Beside a large aircraft the name moves up, clear of the trail. */
  const offsetUpPx = (lengthPx: number) => -Math.max(0, lengthPx - 40) * 0.3;
  const offsetPx = (lengthPx: number, emphasised: boolean) => lengthPx * 0.5 + (emphasised ? 14 : 5);

  /** Fills `near` with the closest on-screen aircraft and returns how many there are. */
  const nearest = (layout: Layout, width: number, height: number, reachM: number): number => {
    let count = 0;
    for (let index = layout.emphasised; index < layout.count; index++) {
      const x = layout.windowX[index];
      const y = layout.windowY[index];
      if (x < 0 || y < 0 || x > width || y > height || layout.depth[index] > reachM) continue;
      const depth = layout.depth[index] * (slots.includes(layout.slots[index]) ? KEEP_BIAS : 1);
      if (count === MAX_CANDIDATES && depth >= nearDepth[count - 1]) continue;
      let at = count < MAX_CANDIDATES ? count++ : count - 1;
      for (; at > 0 && nearDepth[at - 1] > depth; at--) {
        near[at] = near[at - 1];
        nearDepth[at] = nearDepth[at - 1];
      }
      near[at] = index;
      nearDepth[at] = depth;
    }
    return count;
  };

  /** Shows the pinned texts that have room. Returns true when one appeared or went. */
  const placePinned = (view: View): boolean => {
    let changed = false;
    for (const { billboard, width, height, gap, reachM } of pinned) {
      const dx = billboard.position.x - view.x;
      const dy = billboard.position.y - view.y;
      const dz = billboard.position.z - view.z;
      const depth = depthOf(view, dx, dy, dz);
      const seen = depth > 0 && dx * dx + dy * dy + dz * dz < reachM * reachM && !behindHorizon(view, dx, dy, dz);
      const show = seen && placeBox(
        boxes, windowX(view, dx, dy, dz, depth) - width / 2, windowY(view, dx, dy, dz, depth) - gap - height, width, height,
      );
      changed ||= billboard.show !== show;
      billboard.show = show;
    }
    return changed;
  };

  /** Tells the board about the current boxes, if they differ from the last ones it was told of. */
  const announce = (): boolean => {
    const { edges, count } = boxes;
    let same = count === board.taken;
    for (let i = 0; same && i < count * 4; i++) same = Math.abs(edges[i] - announced[i]) < SHIFT_PX;
    // Airport codes start from here even when they are not chosen again.
    board.taken = count;
    if (same) return false;
    announced.set(edges.subarray(0, count * 4));
    board.version++;
    return true;
  };

  const choose = (fleet: Fleet, layout: Layout, view: View, options: LabelOptions) => {
    boxes.count = 0;
    let count = 0;
    const consider = (index: number, emphasised: boolean) => {
      const characters = labelText(fleet.flights[layout.slots[index]]).length;
      const left = layout.windowX[index] + offsetPx(layout.lengthPx[index], emphasised);
      const middle = layout.windowY[index] + offsetUpPx(layout.lengthPx[index]);
      if (!placeBox(boxes, left, middle - LINE_PX / 2, characters * CHARACTER_PX + 6, LINE_PX, emphasised)) return;
      wanted[count] = layout.slots[index];
      wantedIndex[count++] = index;
    };
    for (let index = 0; index < layout.emphasised; index++) {
      consider(index, true);
      // Keep other names off the aircraft itself and the ring around it.
      const reach = offsetPx(layout.lengthPx[index], true);
      placeBox(boxes, layout.windowX[index] - reach, layout.windowY[index] - reach, reach * 2, reach * 2, true);
    }
    const repinned = placePinned(view);
    if (options.nearby && options.cameraHeightM < MAX_CAMERA_HEIGHT_M) {
      const candidates = nearest(layout, view.width, view.height, labelReachM(options.cameraHeightM));
      for (let i = 0; i < candidates && count < MAX_LABELS; i++) consider(near[i], false);
    }

    if (images.size > MAX_IMAGES) {
      collection.removeAll();
      texts = newTexts();
      pool = [];
      images.clear();
    }
    const chosen = wanted.subarray(0, count);
    for (let i = 0; i < MAX_LABELS; i++) if (slots[i] >= 0 && !chosen.includes(slots[i])) slots[i] = -1;
    const { theme } = options;
    for (let i = 0; i < count; i++) {
      let at = slots.indexOf(chosen[i]);
      if (at < 0) at = slots.indexOf(-1);
      slots[at] = chosen[i];
      pool[at] ??= texts.add(LABEL);
      const label = pool[at];
      const emphasised = wantedIndex[i] < layout.emphasised;
      const name = labelText(fleet.flights[chosen[i]]);
      const id = `${theme} ${emphasised ? 'strong ' : ''}${name}`;
      images.add(id);
      label.setImage(id, () => textImage(name, {
        font: emphasised ? FONT_EMPHASISED : FONT,
        color: emphasised ? INK[theme].strong : INK[theme].fill,
        halo: GLOBE_INK[theme].halo,
      }));
      offset.x = Math.round(offsetPx(layout.lengthPx[wantedIndex[i]], emphasised)) - IMAGE_MARGIN_PX;
      offset.y = Math.round(offsetUpPx(layout.lengthPx[wantedIndex[i]]));
      label.pixelOffset = offset;
    }
    pool.forEach((label, i) => { label.show = slots[i] >= 0; });
    // The other layers may have drawn this frame already, so they get one more.
    if (announce() || repinned) onReady();
  };

  return {
    collection,
    /**
     * False while a name is still on its way to the texture, which takes one more frame. Cesium
     * never calls an empty collection ready, so with no names on screen its answer is not asked.
     */
    get settled(): boolean {
      return slots.every((slot) => slot < 0) || (texts as unknown as { ready: boolean }).ready;
    },
    /** Chooses again on the next frame: the selection, hover, filter or theme changed. */
    invalidate(): void {
      chosenAt = -Infinity;
    },
    clear(): void {
      slots.fill(-1);
      for (const label of pool) label.show = false;
      boxes.count = 0;
      announce();
      chosenAt = -Infinity;
    },
    update(fleet: Fleet, state: FleetState, layout: Layout, view: View, options: LabelOptions): void {
      if (!fontReady) return;
      const now = performance.now();
      if (now - chosenAt >= CHOOSE_MS || pinned !== board.pinned) {
        chosenAt = now;
        pinned = board.pinned;
        choose(fleet, layout, view, options);
      } else {
        // The camera may stop before the next choice is due; one more frame settles it.
        timer ??= setTimeout(() => {
          timer = undefined;
          onReady();
        }, CHOOSE_MS);
      }
      for (let i = 0; i < MAX_LABELS; i++) {
        if (slots[i] < 0) continue;
        pool[i].position = Cartesian3.fromArray(state.position as unknown as number[], slots[i] * 3, position);
      }
    },
    destroy(): void {
      destroyed = true;
      clearTimeout(timer);
    },
  };
}
