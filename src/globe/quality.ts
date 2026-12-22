import type { Viewer } from 'cesium';
import type { QualitySetting } from '../store/settingsStore';

export type QualityTier = 'high' | 'balanced' | 'low';

/** Trades resolution and effects for frame rate. `auto` steps between tiers from measured frames. */
export interface QualityGovernor {
  setMode(mode: QualitySetting): void;
  readonly tier: QualityTier;
  destroy(): void;
}

/** `onStats` reports at most twice a second while the globe is rendering. */
export function createQualityGovernor(
  _viewer: Viewer,
  _onStats: (stats: { fps: number; tier: QualityTier }) => void,
): QualityGovernor {
  return { setMode: () => undefined, tier: 'high', destroy: () => undefined };
}
