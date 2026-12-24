import { createWorldTerrainAsync, Ion, Viewer } from 'cesium';
import { useEffect, useRef, useState, type KeyboardEventHandler, type ReactNode } from 'react';
import { Button } from '../components/ui/Button';
import { currentLink } from '../hooks/useShareLink';
import { resolveIonToken } from './ionToken';

type GlobeViewerProps = {
  /** Accessible name, which must also say what the keys do. */
  label?: string;
  onKeyDown?: KeyboardEventHandler;
  onReady?: (viewer: Viewer | null) => void;
};

/** Stands in for the globe, in the middle of what the top bar and the panels leave uncovered (see shell.css). */
function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className={'flex h-full flex-col items-center justify-center gap-4 pb-[var(--sheet)] pt-40 text-center '
        + 'pl-[calc(var(--free-left)-var(--edge)+1.5rem)] pr-[calc(var(--free-right)+1.5rem)]'}
    >
      {children}
    </div>
  );
}

/**
 * Creates the Cesium viewer with no imagery or interface of its own: `environment` supplies the
 * imagery and the app supplies the controls. An optional Ion token adds terrain relief. `onReady`
 * receives the viewer after setup, and null when construction fails, drawing stops or the globe unmounts.
 */
export function GlobeViewer({ label = 'Globe', onKeyDown, onReady }: GlobeViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  /** Set when drawing has stopped for good: the address that brings back what was on screen. */
  const [stoppedAt, setStoppedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return undefined;

    let viewer: Viewer;
    try {
      // Cesium would fall back to WebGL 1, which cannot compile the aircraft's shaders.
      if (typeof WebGL2RenderingContext === 'undefined') throw new Error('WebGL 2 is not available');
      viewer = new Viewer(containerRef.current, {
        baseLayer: false,
        animation: false,
        baseLayerPicker: false,
        fullscreenButton: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        sceneModePicker: false,
        selectionIndicator: false,
        timeline: false,
        navigationHelpButton: false,
        shouldAnimate: false,
        // The container takes focus instead, so the arrow keys work after a click.
        blurActiveElementOnCanvasFocus: false,
        msaaSamples: 4,
        // Draw only when the clock runs, the camera moves or something asks: an idle globe costs nothing.
        requestRenderMode: true,
        maximumRenderTimeChange: 0,
      });
    } catch (error) {
      console.error(error);
      setFailed(true);
      onReady?.(null);
      return undefined;
    }

    viewer.scene.globe.depthTestAgainstTerrain = false;
    // Its star map is fetched when first drawn, in competition with the aircraft; `environment` brings its
    // own later. The `skyBox: false` option would take the Sun and Moon away as well.
    viewer.scene.skyBox = undefined;
    // Cesium's own click and double-click select and track entities; the app handles both.
    viewer.screenSpaceEventHandler.destroy();

    const token = resolveIonToken(import.meta.env.VITE_CESIUM_ION_TOKEN);
    if (token) {
      Ion.defaultAccessToken = token;
      createWorldTerrainAsync()
        .then((terrain) => {
          if (!viewer.isDestroyed()) viewer.terrainProvider = terrain;
        })
        .catch(() => console.warn('Cesium Ion terrain is unavailable; the globe stays smooth.'));
    }

    const { canvas } = viewer.scene;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      viewer.useDefaultRenderLoop = false;
      setStoppedAt(currentLink());
      onReady?.(null);
    };
    // Browsers take the graphics context away when memory is short or the driver restarts, and Cesium
    // cannot rebuild what it held.
    canvas.addEventListener('webglcontextlost', stop);
    // Called with any error that ends Cesium's drawing loop, in place of a dialog holding a stack trace.
    viewer.cesiumWidget.showErrorPanel = (title, _message, error) => {
      console.error(title, error);
      stop();
    };

    onReady?.(viewer);
    return () => {
      canvas.removeEventListener('webglcontextlost', stop);
      onReady?.(null);
      if (!viewer.isDestroyed()) viewer.destroy();
    };
  }, [onReady]);

  if (failed) {
    return (
      <Notice key="failed">
        <p className="max-w-sm text-muted">
          The globe needs WebGL 2, which this browser has turned off or does not support. Turn on hardware
          acceleration, or try another browser. The flight list and search still work.
        </p>
      </Notice>
    );
  }

  if (stoppedAt !== null) {
    const reload = () => {
      window.history.replaceState(null, '', stoppedAt);
      window.location.reload();
    };
    return (
      <Notice key="stopped">
        <p className="max-w-sm text-muted">The globe stopped working. Reload the page to carry on from the same view.</p>
        <Button variant="primary" onClick={reload}>Reload</Button>
      </Notice>
    );
  }

  return (
    <div
      key="globe"
      ref={containerRef}
      role="application"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true, focusVisible: false })}
      // The canvas would paint over an outline, so the focus ring is drawn after it.
      className="relative h-full w-full outline-none focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:border-2 focus-visible:after:border-accent"
    />
  );
}
