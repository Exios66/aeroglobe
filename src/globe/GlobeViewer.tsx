import { createWorldTerrainAsync, Ion, Viewer } from 'cesium';
import { useEffect, useRef, useState } from 'react';
import { resolveIonToken } from './ionToken';

type GlobeViewerProps = {
  onReady?: (viewer: Viewer | null) => void;
};

/**
 * Creates the Cesium viewer with no imagery or interface of its own: `environment` supplies the
 * imagery and the app supplies the controls. An optional Ion token adds terrain relief. `onReady`
 * receives the viewer after setup, and null when construction fails or the globe unmounts.
 */
export function GlobeViewer({ onReady }: GlobeViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return undefined;

    let viewer: Viewer;
    try {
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

    onReady?.(viewer);
    return () => {
      onReady?.(null);
      if (!viewer.isDestroyed()) viewer.destroy();
    };
  }, [onReady]);

  if (failed) {
    return (
      <div key="failed" className="flex h-full items-center justify-center px-6 text-center" role="alert">
        <p className="max-w-sm text-muted">
          The globe needs WebGL, which this browser has turned off or does not support. Turn on hardware
          acceleration, or try another browser. The flight list and search still work.
        </p>
      </div>
    );
  }

  return <div key="globe" ref={containerRef} className="h-full w-full" />;
}
