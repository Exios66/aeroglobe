import type { Viewer } from 'cesium';

/** Long enough for the bundled imagery on a slow connection, short enough not to feel stuck. */
const TILES_TIMEOUT_MS = 6000;
const FADE_MS = 900;

/** Fades out the opening screen that index.html paints before any script has loaded. */
export function dismissBoot(): void {
  const boot = document.getElementById('boot');
  if (!boot || boot.dataset.done !== undefined) return;
  boot.dataset.done = '';
  delete document.documentElement.dataset.booting;
  window.setTimeout(() => boot.remove(), FADE_MS);
}

/** Dismisses the opening screen once the globe has drawn its first tiles. Returns a cleanup. */
export function dismissBootWhenDrawn(viewer: Viewer): () => void {
  let requested = false;
  const stop = viewer.scene.globe.tileLoadProgressEvent.addEventListener((remaining: number) => {
    if (remaining > 0) requested = true;
    else if (requested) dismissBoot();
  });
  const timer = window.setTimeout(dismissBoot, TILES_TIMEOUT_MS);
  return () => {
    stop();
    window.clearTimeout(timer);
  };
}
