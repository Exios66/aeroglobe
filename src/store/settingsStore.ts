import { create } from 'zustand';
import type { AltitudePalette } from '../theme/altitude';

export type ThemeSetting = 'night' | 'day' | 'system';
export type GlobeStyle = 'satellite' | 'chart' | 'street';
export type TrailLength = 'off' | 'short' | 'long';
export type Units = 'aviation' | 'metric';
export type ClockSetting = 'utc' | 'local';
export type QualitySetting = 'auto' | 'high' | 'balanced' | 'low';

/** Everything in the Display panel. Kept in localStorage; nothing else reads or writes the key. */
export interface DisplaySettings {
  theme: ThemeSetting;
  globeStyle: GlobeStyle;
  /** Light the globe from the Sun's real position, with city lights on the night side. */
  sunlight: boolean;
  borders: boolean;
  graticule: boolean;
  airports: boolean;
  atmosphere: boolean;
  stars: boolean;
  glow: boolean;
  altitudePalette: AltitudePalette;
  /** Aircraft size multiplier, 0.6 to 1.8. */
  aircraftScale: number;
  trails: TrailLength;
  labels: boolean;
  /** Carry aircraft past the end of the recording by dead reckoning. */
  projectMotion: boolean;
  /** Restart playback from the beginning when it reaches the end. */
  loop: boolean;
  autoRotate: boolean;
  units: Units;
  clock: ClockSetting;
  quality: QualitySetting;
  showFps: boolean;
}

export const DEFAULT_SETTINGS: DisplaySettings = {
  theme: 'night',
  globeStyle: 'satellite',
  sunlight: true,
  borders: true,
  graticule: false,
  airports: true,
  atmosphere: true,
  stars: true,
  glow: true,
  altitudePalette: 'dusk',
  aircraftScale: 1,
  trails: 'short',
  labels: true,
  projectMotion: true,
  loop: true,
  autoRotate: false,
  units: 'aviation',
  clock: 'utc',
  quality: 'auto',
  showFps: false,
};

export const SETTINGS_KEY = 'aeroglobe.display.v1';
export const AIRCRAFT_SCALE_RANGE: [number, number] = [0.6, 1.8];

const CHOICES: { [K in keyof DisplaySettings]?: readonly DisplaySettings[K][] } = {
  theme: ['night', 'day', 'system'],
  globeStyle: ['satellite', 'chart', 'street'],
  altitudePalette: ['dusk', 'contrast'],
  trails: ['off', 'short', 'long'],
  units: ['aviation', 'metric'],
  clock: ['utc', 'local'],
  quality: ['auto', 'high', 'balanced', 'low'],
};

/** Keeps only known keys with valid values, so an old or edited save can never break the app. */
export function sanitizeSettings(raw: unknown): DisplaySettings {
  const settings: DisplaySettings = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return settings;
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof DisplaySettings)[]) {
    const value = source[key];
    if (typeof value !== typeof DEFAULT_SETTINGS[key]) continue;
    const choices = CHOICES[key] as readonly unknown[] | undefined;
    if (choices && !choices.includes(value)) continue;
    if (key === 'aircraftScale') {
      if (!Number.isFinite(value)) continue;
      settings.aircraftScale = Math.min(AIRCRAFT_SCALE_RANGE[1], Math.max(AIRCRAFT_SCALE_RANGE[0], value as number));
      continue;
    }
    (settings as unknown as Record<string, unknown>)[key] = value;
  }
  return settings;
}

function load(): DisplaySettings {
  try {
    return sanitizeSettings(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? 'null'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function save(settings: DisplaySettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private windows and full storage: the settings still apply for this visit.
  }
}

interface SettingsStoreState {
  settings: DisplaySettings;
  setSettings: (partial: Partial<DisplaySettings>) => void;
  resetSettings: () => void;
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: load(),
  setSettings: (partial) => {
    const settings = sanitizeSettings({ ...get().settings, ...partial });
    save(settings);
    set({ settings });
  },
  resetSettings: () => {
    save(DEFAULT_SETTINGS);
    set({ settings: { ...DEFAULT_SETTINGS } });
  },
}));
