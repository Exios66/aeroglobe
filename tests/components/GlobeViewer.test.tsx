import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobeViewer } from '../../src/globe/GlobeViewer';

const cesium = vi.hoisted(() => ({
  Viewer: vi.fn(),
  createWorldTerrainAsync: vi.fn(),
  Ion: { defaultAccessToken: '' },
}));
vi.mock('cesium', () => cesium);

function makeViewer() {
  let destroyed = false;
  return {
    scene: { globe: { depthTestAgainstTerrain: true } },
    screenSpaceEventHandler: { destroy: vi.fn() },
    terrainProvider: undefined as object | undefined,
    isDestroyed: vi.fn(() => destroyed),
    destroy: vi.fn(() => { destroyed = true; }),
  };
}

let viewer: ReturnType<typeof makeViewer>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('VITE_CESIUM_ION_TOKEN', '');
  cesium.Ion.defaultAccessToken = '';
  viewer = makeViewer();
  cesium.Viewer.mockImplementation(function () { return viewer; });
  cesium.createWorldTerrainAsync.mockResolvedValue({ name: 'terrain' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GlobeViewer', () => {
  it.each(['', '  ', ' your_cesium_ion_token_here '])('makes no Ion requests for token %j', (token) => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', token);
    const onReady = vi.fn();
    const { unmount } = render(<GlobeViewer onReady={onReady} />);
    expect(cesium.Viewer).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ baseLayer: false, requestRenderMode: true }),
    );
    expect(onReady).toHaveBeenCalledExactlyOnceWith(viewer);
    expect(cesium.createWorldTerrainAsync).not.toHaveBeenCalled();
    unmount();
    expect(onReady).toHaveBeenLastCalledWith(null);
    expect(viewer.destroy).toHaveBeenCalledTimes(1);
  });

  it('adds terrain when an Ion token is set', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', ' synthetic-token ');
    render(<GlobeViewer />);
    expect(cesium.Ion.defaultAccessToken).toBe('synthetic-token');
    await act(async () => {});
    expect(viewer.terrainProvider).toEqual({ name: 'terrain' });
  });

  it('stays usable when terrain fails', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'synthetic-token');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cesium.createWorldTerrainAsync.mockRejectedValue(new Error('terrain unavailable'));
    render(<GlobeViewer />);
    await act(async () => {});
    expect(viewer.terrainProvider).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores terrain that arrives after unmount', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'synthetic-token');
    let resolveTerrain!: (terrain: object) => void;
    cesium.createWorldTerrainAsync.mockReturnValue(new Promise((resolve) => { resolveTerrain = resolve; }));
    const { unmount } = render(<GlobeViewer />);
    unmount();
    await act(async () => { resolveTerrain({ name: 'late terrain' }); });
    expect(viewer.terrainProvider).toBeUndefined();
  });

  it('does not destroy an already destroyed viewer during cleanup', () => {
    const { unmount } = render(<GlobeViewer />);
    viewer.destroy();
    unmount();
    expect(viewer.destroy).toHaveBeenCalledTimes(1);
  });

  it('explains what to do when WebGL is unavailable', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    cesium.Viewer.mockImplementation(function () { throw new Error('no WebGL'); });
    const onReady = vi.fn();
    render(<GlobeViewer onReady={onReady} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The globe needs WebGL');
    expect(onReady).toHaveBeenCalledExactlyOnceWith(null);
  });
});
