import { Cartesian3, Event, Matrix4, PerspectiveFrustum, type BillboardCollection, type Viewer } from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAirportLayer, rankAirports } from '../../src/globe/airportLayer';
import { frameOver } from '../../src/globe/cameraPath';
import { placeBox } from '../../src/globe/fleet/declutter';
import { textBoardOf } from '../../src/globe/textBoard';
import type { AirportRow } from '../../src/services/staticData';

const airport = (icao: string, iata: string | null, lat: number, lon: number, name = `${icao} Airport`): AirportRow =>
  [icao, iata, name, '', 'XX', lat, lon, 0, null];

describe('rankAirports', () => {
  it('puts listed majors first, whatever order they arrive in', () => {
    const ranked = rankAirports([
      airport('AAAA', 'QQA', 10, 10),
      airport('EGLL', 'LHR', 51.47, -0.45),
      airport('EBBR', 'BRU', 50.9, 4.48),
    ]);
    expect(ranked.map(({ row, prominence }) => [row[0], prominence])).toEqual([['EGLL', 0], ['EBBR', 1], ['AAAA', 1]]);
  });

  it('thins fields that crowd a more prominent one', () => {
    const ranked = rankAirports([
      airport('EGLL', 'LHR', 51.47, -0.45),
      airport('EGWU', 'NHT', 51.55, -0.42),
      airport('EGTE', 'EXT', 50.73, -3.41),
    ]);
    const level = Object.fromEntries(ranked.map(({ row, prominence }) => [row[0], prominence]));
    expect(level).toEqual({ EGLL: 0, EGTE: 2, EGWU: 3 });
  });

  it('prefers a field named international among close neighbours', () => {
    const ranked = rankAirports([
      airport('AAAA', 'QQA', 10, 10, 'Little Strip'),
      airport('BBBB', 'QQB', 10.1, 10, 'Somewhere International Airport'),
    ]);
    expect([ranked[0].row[0], ranked[0].prominence]).toEqual(['BBBB', 1]);
    expect(ranked[1].prominence).toBe(3);
  });

  it('keeps fields without an IATA code for the closest zoom, and drops those without a position', () => {
    const ranked = rankAirports([airport('ZZZZ', null, -40, -120), airport('YYYY', 'QQY', Number.NaN, 0)]);
    expect(ranked.map(({ row, prominence }) => [row[0], prominence])).toEqual([['ZZZZ', 3]]);
  });

  it('separates fields across the antimeridian by true distance', () => {
    const ranked = rankAirports([airport('AAAA', 'QQA', 0, 179.9), airport('BBBB', 'QQB', 0, -179.9)]);
    expect(ranked.map(({ prominence }) => prominence)).toEqual([1, 3]);
  });
});

describe('createAirportLayer', () => {
  let now: number;
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    // jsdom has no canvas drawing; the layer copes with a missing context.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The layer on a window of 1000 by 500, `height` metres over (0, 0) and facing east at `pitch`. */
  function stage(airports: AirportRow[], height: number, pitch: number) {
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1000 }, clientHeight: { value: 500 } });
    const { position, direction, up } = frameOver(0, 0, height, 90, pitch);
    const right = Cartesian3.cross(direction, up, new Cartesian3());
    const camera = {
      positionWC: position, upWC: up, rightWC: right,
      viewMatrix: Matrix4.computeView(position, direction, up, right, new Matrix4()),
      frustum: new PerspectiveFrustum({ fov: 1, aspectRatio: 2, near: 1, far: 1e9 }),
    };
    const collections: BillboardCollection[] = [];
    const scene = {
      preRender: new Event(),
      postRender: new Event(),
      requestRender: vi.fn(),
      primitives: { add: (part: BillboardCollection) => { collections.push(part); return part; }, remove: () => true },
    };
    const viewer = { scene, camera, canvas, isDestroyed: () => false } as unknown as Viewer;
    const layer = createAirportLayer(viewer);
    layer.setAirports(new Map(airports.map((row) => [row[0], row])));
    const [labels] = collections;
    const marks = collections[collections.length - 1];
    const shown = () => Array.from({ length: labels.length }, (_, i) => labels.get(i)).filter(({ show }) => show);
    return {
      shown,
      scene,
      labels,
      marks,
      board: textBoardOf(viewer),
      /** The codes shown after the next frame in which a choice is due. */
      draw: () => {
        now += 300;
        scene.preRender.raiseEvent();
        return shown().map(({ image }) => image);
      },
    };
  }

  it('asks for another frame until the codes it chose are in the texture atlas', () => {
    const { scene, labels, draw } = stage([airport('AAAA', 'QQA', 0, 0)], 500_000, -90);
    const ready = vi.spyOn(labels as unknown as { ready: boolean }, 'ready', 'get').mockReturnValue(false);
    scene.requestRender.mockClear();
    scene.postRender.raiseEvent();
    expect(scene.requestRender).not.toHaveBeenCalled();
    draw();
    scene.requestRender.mockClear();
    scene.postRender.raiseEvent();
    expect(scene.requestRender).toHaveBeenCalledOnce();
    ready.mockReturnValue(true);
    scene.postRender.raiseEvent();
    expect(scene.requestRender).toHaveBeenCalledOnce();
  });

  it('draws every mark from one shared picture', () => {
    const { marks } = stage([airport('AAAA', 'QQA', 0, 0), airport('BBBB', 'QQB', 0, 1)], 500_000, -90);
    expect([marks.get(0).image, marks.get(1).image]).toEqual(['mark', 'mark']);
  });

  it('leaves out a code where an aircraft has its name, and brings it back when the name has gone', () => {
    const { board, draw } = stage([airport('AAAA', 'QQA', 0, 0), airport('BBBB', 'QQB', 0, 1)], 500_000, -90);
    expect(draw()).toEqual(['night QQA', 'night QQB']);
    board.boxes.count = 0;
    placeBox(board.boxes, 490, 240, 60, 22);
    board.taken = 1;
    board.version++;
    expect(draw()).toEqual(['night QQB']);
    board.taken = 0;
    board.version++;
    expect(draw()).toEqual(['night QQA', 'night QQB']);
  });

  it('draws codes whole up to the horizon, and none beyond it', () => {
    // From 10 km up the horizon is 3.2 degrees away.
    const { draw, shown } = stage(
      [airport('AAAA', 'QQA', 0, 1), airport('BBBB', 'QQB', 0.4, 3.15), airport('CCCC', 'QQC', -0.4, 3.4)], 10_000, -5,
    );
    expect(draw()).toEqual(['night QQA', 'night QQB']);
    expect(shown().map((label) => label.disableDepthTestDistance)).toEqual([Infinity, Infinity]);
  });
});
