import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_KEY, sanitizeSettings, useSettingsStore } from '../../src/store/settingsStore';

describe('settingsStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSettingsStore.getState().resetSettings();
  });

  it('drops unknown keys and invalid values, and limits the size', () => {
    const settings = sanitizeSettings({ theme: 'neon', stars: 'yes', units: 'metric', aircraftScale: 9, extra: 1 });
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, units: 'metric', aircraftScale: 1.8 });
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('saves each change and reads it back on the next visit', async () => {
    useSettingsStore.getState().setSettings({ globeStyle: 'chart', labels: false });
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? '{}')).toMatchObject({ globeStyle: 'chart', labels: false });
    vi.resetModules();
    const { useSettingsStore: next } = await import('../../src/store/settingsStore');
    expect(next.getState().settings.globeStyle).toBe('chart');
  });

  it('still applies a change when storage is unavailable', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    useSettingsStore.getState().setSettings({ theme: 'day' });
    expect(useSettingsStore.getState().settings.theme).toBe('day');
    setItem.mockRestore();
  });
});
