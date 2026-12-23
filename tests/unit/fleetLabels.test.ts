import { Cartesian3, Matrix4, PerspectiveFrustum, type Billboard, type BillboardCollection } from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFleetLabels, type LabelOptions } from '../../src/globe/fleet/labels';
import { createLayout, type Layout } from '../../src/globe/fleet/layout';
import { createView, updateView, type View } from '../../src/globe/fleet/projection';
import { createTextBoard, type PinnedText, type TextBoard } from '../../src/globe/textBoard';
import type { Fleet, FleetState } from '../../src/sim/fleet';

const OPTIONS: LabelOptions = { nearby: true, theme: 'night', cameraHeightM: 500_000 };
const CENTRE = { x: 500, y: 250 };

/** A camera 500 km over (0, 0), looking down on a window of 1000 by 500. */
function overhead(): View {
  const view = createView();
  const position = Cartesian3.fromDegrees(0, 0, 500_000);
  const rotation = Matrix4.computeView(position, new Cartesian3(-1, 0, 0), Cartesian3.UNIT_Z, Cartesian3.UNIT_Y, new Matrix4());
  const { projectionMatrix } = new PerspectiveFrustum({ fov: 1, aspectRatio: 2, near: 1, far: 1e9 });
  updateView(view, position, rotation as unknown as number[], projectionMatrix as unknown as number[], 1000, 500);
  return view;
}

/** Aircraft at window positions; the first `emphasised` of them are selected or hovered. */
function layoutOf(places: { x: number; y: number }[], emphasised = 0): Layout {
  const layout = createLayout(places.length);
  places.forEach(({ x, y }, index) => {
    layout.slots[index] = index;
    layout.windowX[index] = x;
    layout.windowY[index] = y;
    layout.lengthPx[index] = 10;
    layout.depth[index] = 500_000 + index;
  });
  layout.count = places.length;
  layout.emphasised = emphasised;
  return layout;
}

const pinnedAt = (longitude: number, latitude: number, reachM = Infinity): PinnedText => ({
  billboard: { position: Cartesian3.fromDegrees(longitude, latitude), show: true } as Billboard,
  width: 40, height: 14, gap: 4, reachM,
});

describe('createFleetLabels', () => {
  let now: number;
  let board: TextBoard;
  let onReady: () => void;
  let labels: ReturnType<typeof createFleetLabels>;
  const view = overhead();
  const names = ['AAA111', 'BBB222', 'CCC333'];
  const fleet = { flights: names.map((callsign) => ({ callsign, icao24: '' })) } as unknown as Fleet;
  const state = { position: new Float64Array(9) } as unknown as FleetState;

  /** Draws the next frame in which a choice is due and returns the names it shows. */
  const draw = (layout: Layout) => {
    now += 300;
    labels.update(fleet, state, layout, view, OPTIONS);
    const texts = labels.collection.get(0) as BillboardCollection;
    return Array.from({ length: texts.length }, (_, i) => texts.get(i))
      .filter(({ show }) => show).map(({ image }) => image).sort();
  };

  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    // jsdom has no canvas drawing; the labels cope with a missing context.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    board = createTextBoard();
    onReady = vi.fn();
    labels = createFleetLabels(board, onReady);
    vi.mocked(onReady).mockClear();
  });

  afterEach(() => {
    labels.destroy();
    vi.restoreAllMocks();
  });

  it('asks for no more frames while it has no names to draw', () => {
    // Otherwise a paused globe would be redrawn for ever.
    expect(labels.settled).toBe(true);
    labels.clear();
    expect(labels.settled).toBe(true);
  });

  it('shows only the most important of a selected name, a time mark and a callsign in one place', () => {
    const mark = pinnedAt(0, 0);
    board.pinned = [mark];
    const nearby = { x: CENTRE.x - 30, y: CENTRE.y - 11 };
    expect(draw(layoutOf([nearby]))).toEqual([]);
    expect(mark.billboard.show).toBe(true);
    expect(draw(layoutOf([CENTRE, nearby], 1))).toEqual(['night strong AAA111']);
    expect(mark.billboard.show).toBe(false);
    board.pinned = [];
    expect(draw(layoutOf([nearby]))).toEqual(['night AAA111']);
  });

  it('keeps the first of two marks that touch, and gives room to none that cannot be seen', () => {
    const [first, second, behind, faded] = [pinnedAt(0, 0), pinnedAt(0.05, 0), pinnedAt(170, 0), pinnedAt(3, 0, 100_000)];
    board.pinned = [first, second, behind, faded];
    draw(layoutOf([]));
    expect(board.pinned.map(({ billboard }) => billboard.show)).toEqual([true, false, false, false]);
    expect(board.taken).toBe(1);
  });

  it('starts a new texture now and then, so that names seen long ago do not pile up in it', () => {
    const layout = layoutOf([CENTRE]);
    const [first] = fleet.flights;
    draw(layout);
    const texts = labels.collection.get(0);
    for (let i = 0; i < 1000; i++) {
      fleet.flights[0] = { ...first, callsign: `T${i}` };
      expect(draw(layout)).toEqual([`night T${i}`]);
    }
    fleet.flights[0] = first;
    expect(labels.collection.length).toBe(1);
    expect(labels.collection.get(0)).not.toBe(texts);
  });

  it('announces a changed choice once, and then lets the globe rest', () => {
    const layout = layoutOf([CENTRE, { x: 700, y: 250 }]);
    draw(layout);
    expect(board).toMatchObject({ version: 1, taken: 2 });
    expect(onReady).toHaveBeenCalledTimes(1);
    draw(layout);
    draw(layout);
    expect(board.version).toBe(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    layout.windowX[1] = 720;
    draw(layout);
    expect(board.version).toBe(2);
    labels.clear();
    expect(board).toMatchObject({ version: 3, taken: 0 });
  });
});
