import { useSyncExternalStore } from 'react';

/** Live result of a media query; false where `matchMedia` does not exist. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener?.('change', notify);
      return () => list.removeEventListener?.('change', notify);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}

export const useIsMobile = () => useMediaQuery('(max-width: 767px)');
/** Windows with room for one panel beside or below the globe: a drawer, the flight card or the tour's caption. */
export const useOnePanel = () => useMediaQuery('(max-width: 1199px), (max-height: 500px)');
export const useReducedMotion = () => useMediaQuery('(prefers-reduced-motion: reduce)');
