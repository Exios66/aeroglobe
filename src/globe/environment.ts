import type { Viewer } from 'cesium';
import type { DisplaySettings } from '../store/settingsStore';
import type { Theme } from '../hooks/useTheme';

/** Everything that is not traffic: imagery, vector coastlines, light, atmosphere, stars, glow. */
export interface Environment {
  /** Applies the settings; cheap when nothing relevant changed. */
  update(settings: DisplaySettings, theme: Theme): void;
  destroy(): void;
}

export function createEnvironment(_viewer: Viewer): Environment {
  return { update: () => undefined, destroy: () => undefined };
}
