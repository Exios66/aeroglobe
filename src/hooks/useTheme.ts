import { useEffect } from 'react';
import { useSettingsStore } from '../store/settingsStore';
import { useMediaQuery } from './useMediaQuery';

export type Theme = 'night' | 'day';

/** The theme in force, with `system` resolved. */
export function useTheme(): Theme {
  const setting = useSettingsStore((state) => state.settings.theme);
  const prefersLight = useMediaQuery('(prefers-color-scheme: light)');
  if (setting !== 'system') return setting;
  return prefersLight ? 'day' : 'night';
}

/** Publishes the theme as `data-theme` on the document root, which selects the CSS tokens. */
export function useApplyTheme(): Theme {
  const theme = useTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'day' ? '#eef2fb' : '#0b1130');
  }, [theme]);
  return theme;
}
