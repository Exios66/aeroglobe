import { useLayoutEffect, type RefObject } from 'react';

/** Keeps a CSS variable on the page equal to an element's height, for what is laid out around it. */
export function usePublishedHeight(ref: RefObject<HTMLElement>, name: `--${string}`): void {
  // After every render, so that effects which measure the page find it already up to date.
  useLayoutEffect(() => {
    if (ref.current) document.documentElement.style.setProperty(name, `${ref.current.offsetHeight}px`);
  });
  useLayoutEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    const observer = typeof ResizeObserver === 'undefined' || !element ? null : new ResizeObserver(() => {
      root.style.setProperty(name, `${element.offsetHeight}px`);
    });
    if (element) observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(name);
    };
  }, [ref, name]);
}
