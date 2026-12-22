import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { useGlobeApi } from '../../globe/globeApi';
import { openingTime } from '../../sim/insights';
import { useFlightStore, useSettingsStore, useUiStore } from '../../store';
import type { PlaybackSpeed } from '../../utils/playback';
import { sourceKind } from '../layout/describePicture';
import { useFeed } from '../layout/feed';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import './intro.css';
import { tourStops } from './tourStops';
import { useSkyInsights } from './useSkyInsights';

/** Slow enough that the numbers in the captions still match the picture while they are read. */
const TOUR_SPEED: PlaybackSpeed = 10;
/** Keys that the focused control needs for itself. */
const USES_ARROWS = 'input, select, textarea, [role="slider"], [contenteditable="true"]';

/** A few views computed from the loaded data, each with one caption. */
export function Tour() {
  const step = useUiStore((state) => state.tourStep);
  const touring = step !== null;
  return touring ? <TourPanel step={step} /> : null;
}

function TourPanel({ step }: { step: number }) {
  const setTourStep = useUiStore((state) => state.setTourStep);
  const range = useUiStore((state) => state.timeWindow);
  const settings = useSettingsStore((state) => state.settings);
  const api = useGlobeApi((state) => state.api);
  const { source, stale } = useFeed();
  const insights = useSkyInsights(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const kind = sourceKind(source, stale, range?.recordedEnd ?? null);

  const stops = useMemo(() => (insights && range ? tourStops(insights, {
    kind,
    clock: settings.clock,
    units: settings.units,
    palette: settings.altitudePalette,
    sunlight: settings.sunlight,
    projects: range.end > range.recordedEnd,
    recordedEnd: range.recordedEnd,
  }) : []), [insights, range, kind, settings.clock, settings.units, settings.altitudePalette, settings.sunlight]);
  const index = Math.min(step, Math.max(0, stops.length - 1));
  const stop = stops.at(index);

  const go = useCallback((to: number) => {
    if (to < 0) return;
    if (to === 0) nextRef.current?.focus();
    setTourStep(to < stops.length ? to : null);
  }, [setTourStep, stops.length]);

  // Set the clock to the moment the captions describe, and put everything back on leaving.
  useEffect(() => {
    const ui = useUiStore.getState();
    const { playbackSpeed } = ui;
    const live = kind === 'live';
    if (!live && ui.timeWindow) {
      ui.seek(openingTime(ui.timeWindow));
      ui.setPlaybackSpeed(TOUR_SPEED);
    }
    const trigger = document.querySelector<HTMLElement>('[data-tour-trigger]');
    return () => {
      if (!live) useUiStore.getState().setPlaybackSpeed(playbackSpeed);
      useUiStore.getState().setFollowMode('free');
      trigger?.focus({ preventScroll: true });
    };
  }, [kind]);

  const ready = stop !== undefined;
  useEffect(() => {
    if (ready) headingRef.current?.focus({ preventScroll: true });
  }, [ready]);

  // Opening and closing the flight card moves focus there; the tour's own buttons should keep it.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!panelRef.current?.contains(document.activeElement)) nextRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [index]);

  const flight = stop?.flight;
  const view = stop?.view;
  useEffect(() => {
    if (!ready) return undefined;
    const { selectFlight } = useFlightStore.getState();
    const { setFollowMode } = useUiStore.getState();
    if (flight) {
      selectFlight(flight);
      setFollowMode('chase');
      return () => {
        // Only let go of the aircraft the tour chose, not one the visitor picked since.
        if (useFlightStore.getState().selectedFlightId === flight) selectFlight(null);
        setFollowMode('free');
        // Closing the tour here would leave the camera low over nothing in particular.
        if (useUiStore.getState().tourStep === null) window.setTimeout(() => useGlobeApi.getState().api?.home());
      };
    }
    selectFlight(null);
    setFollowMode('free');
    // The globe releases a followed aircraft in response to the lines above; move the camera after.
    const timer = window.setTimeout(() => {
      if (view) api?.flyTo(view);
      else api?.home();
    });
    return () => window.clearTimeout(timer);
  }, [api, ready, flight, view]);

  // Lets the credits sit just above the caption on phones, however long it is.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--tour-height', `${panelRef.current?.offsetHeight ?? 0}px`);
    return () => { root.style.removeProperty('--tour-height'); };
  }, [stop]);

  const aboutTime = stop?.id === 'time';
  useEffect(() => {
    const dock = document.querySelector('[data-dock]');
    dock?.toggleAttribute('data-highlight', aboutTime);
    return () => dock?.removeAttribute('data-highlight');
  }, [aboutTime]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        setTourStep(null);
        return;
      }
      if (event.target instanceof Element && event.target.closest(USES_ARROWS)) return;
      if (event.key === 'ArrowRight') go(Math.min(index + 1, stops.length - 1));
      else if (event.key === 'ArrowLeft') go(index - 1);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [go, index, stops.length, setTourStep]);

  if (!stop) return null;
  const last = index === stops.length - 1;
  return (
    <section
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="tour-panel surface absolute z-[26] w-[var(--tour)] border-r border-t border-line/15 p-5 max-md:w-auto max-md:border-r-0 max-md:p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="figures text-xs text-muted">{`Step ${index + 1} of ${stops.length}`}</p>
        <IconButton icon="close" label="Close tour" className="-mr-2 -mt-3" onClick={() => setTourStep(null)} />
      </div>
      <div aria-live="polite">
        <h2 ref={headingRef} id={titleId} tabIndex={-1} className="display text-balance text-xl !outline-none">{stop.title}</h2>
        <p className="mt-2 text-ink/80">{stop.body}</p>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        {index > 0 && <Button onClick={() => go(index - 1)}>Back</Button>}
        <Button ref={nextRef} variant="primary" onClick={() => go(index + 1)}>{last ? 'Finish' : 'Next'}</Button>
      </div>
    </section>
  );
}
