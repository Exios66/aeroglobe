import { Cartesian2, Cartesian3, Color, HorizontalOrigin, LabelCollection, LabelStyle, VerticalOrigin, type Label } from 'cesium';
import type { Theme } from '../../hooks/useTheme';
import type { Fleet, FleetState } from '../../sim/fleet';
import { createBoxes, placeBox } from './declutter';
import type { Layout } from './layout';

const MAX_LABELS = 62;
/** Neighbours tried for a label, nearest first; crowding turns many of them down. */
const MAX_CANDIDATES = 160;
const MAX_CAMERA_HEIGHT_M = 1_200_000;
/** Looking towards the horizon, names further off than this would pile up along it. */
const labelReachM = (cameraHeightM: number) => 90_000 + cameraHeightM * 2.5;
/** The choice of labels settles at this pace; their positions follow every frame. */
const CHOOSE_MS = 250;
/** Glyphs are drawn at twice their size so they stay sharp on dense screens. */
const FONT = "26px B612, 'Segoe UI', sans-serif";
const FONT_EMPHASISED = "bold 28px B612, 'Segoe UI', sans-serif";
const CHARACTER_PX = 8.6;
const LINE_PX = 22;
/** Aircraft hidden by the Earth are never chosen, so labels need no depth test of their own. */
const LABEL = {
  position: Cartesian3.ZERO,
  style: LabelStyle.FILL_AND_OUTLINE,
  scale: 0.5,
  outlineWidth: 4,
  horizontalOrigin: HorizontalOrigin.LEFT,
  verticalOrigin: VerticalOrigin.CENTER,
  disableDepthTestDistance: Number.POSITIVE_INFINITY,
};
/** Labels already on screen count as nearer, so two aircraft do not trade places every moment. */
const KEEP_BIAS = 0.75;

const INK: Record<Theme, { fill: Color; strong: Color; outline: Color }> = {
  night: {
    fill: Color.fromCssColorString('#d5defa'),
    strong: Color.WHITE,
    outline: Color.fromCssColorString('#070b24').withAlpha(0.7),
  },
  day: {
    fill: Color.fromCssColorString('#141d4a'),
    strong: Color.fromCssColorString('#0b1130'),
    outline: Color.WHITE.withAlpha(0.9),
  },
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
export function createFleetLabels(onReady: () => void) {
  const collection = new LabelCollection();
  const pool: Label[] = [];
  const slots = new Int32Array(MAX_LABELS).fill(-1);
  const wanted = new Int32Array(MAX_LABELS);
  /** Layout index behind each wanted slot. */
  const wantedIndex = new Int32Array(MAX_LABELS);
  const near = new Int32Array(MAX_CANDIDATES);
  const nearDepth = new Float64Array(MAX_CANDIDATES);
  const boxes = createBoxes(MAX_LABELS + 2);
  const position = new Cartesian3();
  const offset = new Cartesian2();
  let chosenAt = -Infinity;
  let fontReady = false;
  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Cesium keeps the first rendering of every glyph, so nothing is drawn until the typeface is in.
  const ready = () => {
    if (destroyed) return;
    fontReady = true;
    onReady();
  };
  Promise.all([document.fonts?.load(FONT), document.fonts?.load(FONT_EMPHASISED)]).then(ready, ready);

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

  const choose = (fleet: Fleet, layout: Layout, width: number, height: number, options: LabelOptions) => {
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
    if (options.nearby && options.cameraHeightM < MAX_CAMERA_HEIGHT_M) {
      const candidates = nearest(layout, width, height, labelReachM(options.cameraHeightM));
      for (let i = 0; i < candidates && count < MAX_LABELS; i++) consider(near[i], false);
    }

    const chosen = wanted.subarray(0, count);
    for (let i = 0; i < MAX_LABELS; i++) if (slots[i] >= 0 && !chosen.includes(slots[i])) slots[i] = -1;
    const ink = INK[options.theme];
    for (let i = 0; i < count; i++) {
      let at = slots.indexOf(chosen[i]);
      if (at < 0) at = slots.indexOf(-1);
      slots[at] = chosen[i];
      pool[at] ??= collection.add(LABEL);
      const label = pool[at];
      const emphasised = wantedIndex[i] < layout.emphasised;
      label.font = emphasised ? FONT_EMPHASISED : FONT;
      label.text = labelText(fleet.flights[chosen[i]]);
      label.fillColor = emphasised ? ink.strong : ink.fill;
      label.outlineColor = ink.outline;
      offset.x = Math.round(offsetPx(layout.lengthPx[wantedIndex[i]], emphasised));
      offset.y = Math.round(offsetUpPx(layout.lengthPx[wantedIndex[i]]));
      label.pixelOffset = offset;
    }
    pool.forEach((label, i) => { label.show = slots[i] >= 0; });
  };

  return {
    collection,
    /**
     * False while a glyph is still on its way to the texture, which takes one more frame. Cesium
     * never calls an empty collection ready, so with no names on screen its answer is not asked.
     */
    get settled(): boolean {
      return slots.every((slot) => slot < 0) || (collection as unknown as { ready: boolean }).ready;
    },
    /** Chooses again on the next frame: the selection, hover, filter or theme changed. */
    invalidate(): void {
      chosenAt = -Infinity;
    },
    clear(): void {
      slots.fill(-1);
      for (const label of pool) label.show = false;
      chosenAt = -Infinity;
    },
    update(fleet: Fleet, state: FleetState, layout: Layout, width: number, height: number, options: LabelOptions): void {
      if (!fontReady) return;
      const now = performance.now();
      if (now - chosenAt >= CHOOSE_MS) {
        chosenAt = now;
        choose(fleet, layout, width, height, options);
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
