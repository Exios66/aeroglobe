import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { GlobeViewer } from '../../src/globe/GlobeViewer';
import { useFlightStore } from '../../src/store';

const cesium = vi.hoisted(() => ({
  Viewer: vi.fn(),
  createWorldTerrainAsync: vi.fn(),
  Ion: { defaultAccessToken: '' },
}));
vi.mock('cesium', () => cesium);

function makeViewer() {
  let destroyed = false;
  return {
    scene: { globe: { depthTestAgainstTerrain: true }, skyBox: {} as object | undefined, canvas: document.createElement('canvas') },
    cesiumWidget: {} as { showErrorPanel?: (title: string, message?: string, error?: string) => void },
    useDefaultRenderLoop: true,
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
  vi.stubGlobal('WebGL2RenderingContext', class {});
  cesium.Ion.defaultAccessToken = '';
  viewer = makeViewer();
  cesium.Viewer.mockImplementation(function () { return viewer; });
  cesium.createWorldTerrainAsync.mockResolvedValue({ name: 'terrain' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GlobeViewer', () => {
  it.each(['', '  ', ' your_cesium_ion_token_here '])('makes no Ion requests for token %j', (token) => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', token);
    const onReady = vi.fn();
    const { unmount } = render(<GlobeViewer label="Globe" onReady={onReady} />);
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

  it("drops Cesium's own star map before a frame can fetch it, and keeps its Sun and Moon", () => {
    render(<GlobeViewer label="Globe" />);
    expect(viewer.scene.skyBox).toBeUndefined();
    expect(cesium.Viewer.mock.calls[0][1]).not.toHaveProperty('skyBox');
  });

  it('adds terrain when an Ion token is set', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', ' synthetic-token ');
    render(<GlobeViewer label="Globe" />);
    expect(cesium.Ion.defaultAccessToken).toBe('synthetic-token');
    await act(async () => {});
    expect(viewer.terrainProvider).toEqual({ name: 'terrain' });
  });

  it('stays usable when terrain fails', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'synthetic-token');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cesium.createWorldTerrainAsync.mockRejectedValue(new Error('terrain unavailable'));
    render(<GlobeViewer label="Globe" />);
    await act(async () => {});
    expect(viewer.terrainProvider).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores terrain that arrives after unmount', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'synthetic-token');
    let resolveTerrain!: (terrain: object) => void;
    cesium.createWorldTerrainAsync.mockReturnValue(new Promise((resolve) => { resolveTerrain = resolve; }));
    const { unmount } = render(<GlobeViewer label="Globe" />);
    unmount();
    await act(async () => { resolveTerrain({ name: 'late terrain' }); });
    expect(viewer.terrainProvider).toBeUndefined();
  });

  it('does not destroy an already destroyed viewer during cleanup', () => {
    const { unmount } = render(<GlobeViewer label="Globe" />);
    viewer.destroy();
    unmount();
    expect(viewer.destroy).toHaveBeenCalledTimes(1);
  });

  it('has a name, takes the keyboard, and takes focus when pressed', () => {
    const onKeyDown = vi.fn();
    render(<GlobeViewer label="Globe of recorded aircraft" onKeyDown={onKeyDown} />);
    const globe = screen.getByRole('application', { name: 'Globe of recorded aircraft' });
    fireEvent.pointerDown(globe);
    expect(globe).toHaveFocus();
    fireEvent.keyDown(globe, { key: 'ArrowLeft' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it('explains what to do when WebGL is unavailable', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    cesium.Viewer.mockImplementation(function () { throw new Error('no WebGL'); });
    const onReady = vi.fn();
    render(<GlobeViewer label="Globe" onReady={onReady} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The globe needs WebGL');
    expect(onReady).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('gives the same explanation, and starts nothing, when there is only WebGL 1', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    render(<GlobeViewer label="Globe" />);
    expect(screen.getByRole('alert')).toHaveTextContent('The globe needs WebGL 2');
    expect(cesium.Viewer).not.toHaveBeenCalled();
  });

  it.each([
    ['the browser drops the graphics context', () => viewer.scene.canvas.dispatchEvent(new Event('webglcontextlost'))],
    ['Cesium reports an error while drawing', () => viewer.cesiumWidget.showErrorPanel?.('Rendering has stopped.', undefined, 'RangeError')],
  ])('lets go of the globe once and offers the same view again when %s', async (_name, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useFlightStore.setState({ selectedFlightId: '478f5c' });
    const reload = vi.fn();
    vi.stubGlobal('location', { origin: 'http://localhost', pathname: '/', hash: '', reload });
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const onReady = vi.fn();
    render(<GlobeViewer label="Globe" onReady={onReady} />);
    act(() => { fail(); fail(); });
    expect(onReady.mock.calls).toEqual([[viewer], [null]]);
    expect(viewer.useDefaultRenderLoop).toBe(false);
    expect(viewer.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('The globe stopped working');
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(replaceState).toHaveBeenCalledWith(null, '', expect.stringContaining('flight=478f5c'));
    expect(reload).toHaveBeenCalledTimes(1);
    useFlightStore.setState({ selectedFlightId: null });
  });
});
