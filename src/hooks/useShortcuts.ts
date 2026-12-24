import { useEffect } from 'react';
import { openAbout } from '../components/about/openAbout';
import { togglePlayback } from '../components/timeline/TimeScrubber';

/** Elements that already do something with the space bar. */
const USES_SPACE = 'button, a, summary, select, textarea, [contenteditable="true"], [role="switch"], [role="option"], [role="radio"], input:not([type="range"])';
const TYPING = 'input:not([type="range"], [type="checkbox"], [type="radio"]), select, textarea, [contenteditable="true"]';

/** "/" moves to search, "?" opens the About panel and the space bar plays or pauses, except where those keys mean something else. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (event.key === '/' && !target.closest(TYPING)) {
        const search = document.querySelector<HTMLInputElement>('input[role="combobox"], input[type="search"]');
        if (!search) return;
        event.preventDefault();
        search.focus();
        // It cannot take focus while it is hidden.
        if (document.activeElement !== search) return;
        search.select();
        search.click();
      } else if (event.key === '?' && !target.closest(TYPING)) {
        event.preventDefault();
        openAbout();
      } else if (event.key === ' ' && !event.repeat && !target.closest(USES_SPACE)) {
        event.preventDefault();
        togglePlayback();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
