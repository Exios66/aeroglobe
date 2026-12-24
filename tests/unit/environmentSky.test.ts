import { GeographicTilingScheme, type Viewer } from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEnvironment, type Environment } from '../../src/globe/environment';
import { loadPicture, loadSky, type SkyFaces } from '../../src/globe/pictures';
import type { DisplaySettings } from '../../src/store/settingsStore';

vi.mock('../../src/globe/pictures', async (original) => ({
  ...await original<typeof import('../../src/globe/pictures')>(),
  loadPicture: vi.fn(),
  loadSky: vi.fn(),
  // Tiles need a canvas that can draw, which jsdom has not.
  PictureTileProvider: vi.fn(function () { return { tilingScheme: new GeographicTilingScheme() }; }),
}));
vi.mock('../../src/globe/vectorTiles', async (original) => ({
  ...await original<typeof import('../../src/globe/vectorTiles')>(),
  loadWorld: () => new Promise(() => {}),
}));

const SETTINGS = {
  globeStyle: 'satellite', sunlight: true, borders: false, graticule: false, atmosphere: true, stars: true, glow: false,
} as DisplaySettings;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/** Lets promise handlers run. */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('the star map', () => {
  let scene: { skyBox?: { sources: unknown }; sun: { show: boolean }; moon: { show: boolean } } & Record<string, unknown>;
  let day: ReturnType<typeof deferred<ImageBitmap>>;
  let sky: ReturnType<typeof deferred<SkyFaces>>;
  let environment: Environment;
  const faces = {} as SkyFaces;

  beforeEach(() => {
    // Cesium looks these up when it makes a material.
    vi.stubGlobal('ImageBitmap', class {});
    vi.stubGlobal('OffscreenCanvas', class {});
    day = deferred();
    sky = deferred();
    vi.mocked(loadPicture).mockReset().mockImplementation((url) => (url.includes('day') ? day.promise : new Promise(() => {})));
    vi.mocked(loadSky).mockReset().mockReturnValue(sky.promise);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    scene = {
      globe: { imageryLayers: { add: vi.fn(), remove: vi.fn() } },
      preRender: { addEventListener: () => () => {} },
      requestRender: vi.fn(),
      sun: { show: true },
      moon: { show: true },
      fog: {},
    };
    environment = createEnvironment({ scene, camera: { positionCartographic: { height: 2e7 } } } as unknown as Viewer);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const picture = { width: 4096, close: vi.fn() } as unknown as ImageBitmap;

  it('is asked for only once the day picture has arrived, and then drawn', async () => {
    environment.update(SETTINGS, 'night');
    expect(loadSky).not.toHaveBeenCalled();
    expect(scene.skyBox).toBeUndefined();
    expect(scene.sun.show).toBe(true);
    day.resolve(picture);
    await settle();
    expect(loadSky).toHaveBeenCalledTimes(1);
    sky.resolve(faces);
    await settle();
    expect(scene.skyBox?.sources).toBe(faces);
  });

  it('still comes when the day picture cannot be loaded', async () => {
    environment.update(SETTINGS, 'night');
    day.reject(new Error('offline'));
    await settle();
    expect(loadSky).toHaveBeenCalledTimes(1);
  });

  it('does not wait on the chart, which has no picture', () => {
    environment.update({ ...SETTINGS, globeStyle: 'chart' }, 'night');
    expect(loadSky).toHaveBeenCalledTimes(1);
  });

  it('stays away if the theme changed while it loaded, and comes back with the night', async () => {
    environment.update(SETTINGS, 'night');
    day.resolve(picture);
    await settle();
    environment.update(SETTINGS, 'day');
    sky.resolve(faces);
    await settle();
    expect(scene.skyBox).toBeUndefined();
    environment.update(SETTINGS, 'night');
    expect(scene.skyBox?.sources).toBe(faces);
    environment.update({ ...SETTINGS, stars: false }, 'night');
    expect(scene.skyBox).toBeUndefined();
    expect(loadSky).toHaveBeenCalledTimes(1);
  });

  it('is left alone when the globe goes before it arrives', async () => {
    environment.update(SETTINGS, 'night');
    day.resolve(picture);
    await settle();
    environment.destroy();
    sky.resolve(faces);
    await settle();
    expect(scene.skyBox).toBeUndefined();
  });
});
