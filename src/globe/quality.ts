import type { Viewer } from 'cesium';
import type { QualitySetting } from '../store/settingsStore';
import { suppressGlow } from './environment';

export type QualityTier = 'high' | 'balanced' | 'low';

/** Trades resolution and effects for frame rate. `auto` steps between tiers from measured frames. */
export interface QualityGovernor {
  setMode(mode: QualitySetting): void;
  readonly tier: QualityTier;
  destroy(): void;
}

interface TierProfile {
  /** Most device pixels drawn per CSS pixel. */
  maxPixelRatio: number;
  msaaSamples: number;
  fxaa: boolean;
  /** Largest error in map detail, in pixels; lower is sharper and loads more tiles. */
  maximumScreenSpaceError: number;
  glow: boolean;
}

export const TIER_PROFILES: Record<QualityTier, TierProfile> = {
  high: { maxPixelRatio: 2, msaaSamples: 4, fxaa: false, maximumScreenSpaceError: 1.6, glow: true },
  balanced: { maxPixelRatio: 1.25, msaaSamples: 2, fxaa: false, maximumScreenSpaceError: 2, glow: true },
  low: { maxPixelRatio: 1, msaaSamples: 1, fxaa: true, maximumScreenSpaceError: 3, glow: false },
};

const LADDER: QualityTier[] = ['low', 'balanced', 'high'];

/** Below this many frames a second, movement looks uneven. */
const SLOW_FPS = 38;
/** At or above this there is room to try more. */
const FAST_FPS = 55;
/** Seconds of slowness before stepping down, and of headroom before stepping up. */
const SLOW_SECONDS = 2.5;
const FAST_SECONDS = 20;
/** Seconds ignored after a change, while new buffers and tiles settle. */
const SETTLE_SECONDS = 2;
/** A step down must raise the frame rate by this factor to show that drawing was the limit. */
const WORTHWHILE = 1.12;

export interface GovernorState {
  tier: QualityTier;
  /** The highest tier still worth trying; a tier that proved too slow is not tried again. */
  ceiling: QualityTier;
  slowS: number;
  fastS: number;
  settleS: number;
  /** Frame rate just before the last step down, until the effect of that step is known. */
  fpsBeforeDrop: number | null;
  /** Set once a step down made no difference and was undone: the limit is elsewhere, so quality is left alone. */
  held: boolean;
}

export function initialGovernor(tier: QualityTier): GovernorState {
  return { tier, ceiling: 'high', slowS: 0, fastS: 0, settleS: SETTLE_SECONDS, fpsBeforeDrop: null, held: false };
}

/**
 * Decides the tier after `seconds` of uninterrupted rendering at `fps`. Slowness has to last a
 * little and headroom a lot, and a tier that was too slow is never retried, so it cannot oscillate.
 * A step down that gains nothing, as on a browser held to 30 frames a second, is taken back for good.
 */
export function stepGovernor(state: GovernorState, fps: number, seconds: number): GovernorState {
  if (state.settleS > 0) return { ...state, settleS: Math.max(0, state.settleS - seconds) };
  let next = state;
  if (state.fpsBeforeDrop !== null) {
    if (fps < SLOW_FPS && fps < state.fpsBeforeDrop * WORTHWHILE) {
      const before = LADDER[LADDER.indexOf(state.tier) + 1];
      return { ...initialGovernor(before), ceiling: before, held: true };
    }
    next = { ...state, fpsBeforeDrop: null };
  }
  const rung = LADDER.indexOf(next.tier);
  if (fps < SLOW_FPS) {
    const slowS = next.slowS + seconds;
    if (next.held || rung === 0 || slowS < SLOW_SECONDS) return { ...next, slowS, fastS: 0 };
    const tier = LADDER[rung - 1];
    return { ...initialGovernor(tier), ceiling: tier, fpsBeforeDrop: fps };
  }
  const slowS = Math.max(0, next.slowS - seconds);
  if (fps < FAST_FPS) return { ...next, slowS, fastS: 0 };
  const fastS = next.fastS + seconds;
  if (fastS < FAST_SECONDS || rung >= LADDER.indexOf(next.ceiling)) return { ...next, slowS, fastS };
  return { ...initialGovernor(LADDER[rung + 1]), ceiling: next.ceiling };
}

export interface DeviceHints {
  /** GPU name, when the browser gives one. */
  renderer: string;
  cores: number;
  memoryGb: number;
  /** The main pointer is a finger. */
  touch: boolean;
}

/** Where `auto` starts, before any frame has been measured. */
export function guessTier({ renderer, cores, memoryGb, touch }: DeviceHints): QualityTier {
  if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)) return 'low';
  if (cores <= 2 || memoryGb <= 2) return 'low';
  if (touch || cores <= 4 || memoryGb <= 4) return 'balanced';
  return 'high';
}

function readHints(canvas: HTMLCanvasElement): DeviceHints {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '',
    cores: navigator.hardwareConcurrency || 8,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
    touch: window.matchMedia?.('(pointer: coarse)').matches ?? false,
  };
}

/** Shortest stretch of rendering that gives one measurement; also keeps reports to two a second. */
const WINDOW_MS = 500;
/** With very slow frames a window still holds at least this many. */
const WINDOW_FRAMES = 3;

/** `onStats` reports at most twice a second while the globe is rendering. */
export function createQualityGovernor(
  viewer: Viewer,
  onStats: (stats: { fps: number; tier: QualityTier }) => void,
): QualityGovernor {
  const { scene } = viewer;
  let mode: QualitySetting = 'auto';
  let state = initialGovernor(guessTier(readHints(scene.canvas)));
  let applied = '';

  const tier = (): QualityTier => (mode === 'auto' ? state.tier : mode);

  const apply = () => {
    const profile = TIER_PROFILES[tier()];
    const ratio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);
    const key = `${tier()} ${ratio}`;
    if (key === applied) return;
    applied = key;
    // The viewer otherwise draws one pixel per CSS pixel, so this is the true pixel ratio.
    viewer.resolutionScale = ratio;
    scene.msaaSamples = profile.msaaSamples;
    scene.postProcessStages.fxaa.enabled = profile.fxaa;
    scene.globe.maximumScreenSpaceError = profile.maximumScreenSpaceError;
    suppressGlow(viewer, !profile.glow);
    scene.requestRender();
  };

  // The scene ticks on every animation frame but draws only when needed. A frame's duration is
  // known only when it drew and the next tick followed: any other gap is idleness, not slowness.
  let drew = false;
  let tickStart = 0;
  let frames: number[] = [];
  let elapsed = 0;

  const restart = () => {
    drew = false;
    frames = [];
    elapsed = 0;
  };

  const removeTick = scene.preUpdate.addEventListener(() => {
    const now = performance.now();
    if (drew) {
      frames.push(now - tickStart);
      elapsed += now - tickStart;
    } else if (elapsed > 0) {
      restart();
    }
    drew = false;
    tickStart = now;
    if (elapsed < WINDOW_MS || frames.length < WINDOW_FRAMES) return;
    // The median ignores a single hitch, such as a shader compiling.
    const median = frames.sort((a, b) => a - b)[frames.length >> 1];
    const fps = 1000 / median;
    const seconds = elapsed / 1000;
    frames = [];
    elapsed = 0;
    if (mode === 'auto') {
      state = stepGovernor(state, fps, seconds);
      apply();
    }
    onStats({ fps: Math.round(fps), tier: tier() });
  });
  const removeDraw = scene.postRender.addEventListener(() => {
    drew = true;
  });
  document.addEventListener('visibilitychange', restart);
  // Moving the window to another display, or zooming the page, changes the pixel ratio.
  window.addEventListener('resize', apply);
  apply();

  return {
    setMode(next) {
      if (next === mode) return;
      mode = next;
      restart();
      if (mode === 'auto') state = initialGovernor(state.tier);
      apply();
    },
    get tier() {
      return tier();
    },
    destroy() {
      removeTick();
      removeDraw();
      document.removeEventListener('visibilitychange', restart);
      window.removeEventListener('resize', apply);
    },
  };
}
