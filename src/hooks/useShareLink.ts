import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { useGlobeApi } from '../globe/globeApi';
import { openingTime } from '../sim/insights';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../store';
import { decodeSharedView, encodeSharedView, type SharedView } from '../utils/shareLink';

export type ShareResult = 'copied' | 'shared' | 'cancelled' | 'failed';

/** The first thing a shared link asked for that is not there, as the link has it. */
export interface MissingFromLink {
  part: 'day' | 'hour' | 'flight';
  value: string;
}

/** Lets the status line say that a link shows something other than what was shared. */
export const useMissingFromLink = create<{ missing: MissingFromLink | null }>(() => ({ missing: null }));

/** The visitor has moved on from the link once another flight, hour or day is chosen. */
function forgetMissing(): void {
  if (useMissingFromLink.getState().missing) useMissingFromLink.setState({ missing: null });
}
useUiStore.subscribe((now, before) => {
  if (now.selectedHour !== before.selectedHour || now.selectedDataDay !== before.selectedDataDay) forgetMissing();
});
useFlightStore.subscribe((now, before) => {
  if (now.selectedFlightId !== null && now.selectedFlightId !== before.selectedFlightId) forgetMissing();
});

function reportMissing(part: MissingFromLink['part'], value: string | number): void {
  if (!useMissingFromLink.getState().missing) useMissingFromLink.setState({ missing: { part, value: String(value) } });
}

/** Link to what is on screen now. */
export function currentLink(): string {
  const ui = useUiStore.getState();
  const view = useGlobeApi.getState().api?.currentView();
  const hash = encodeSharedView({
    day: useCatalogStore.getState().dayDate ?? undefined,
    hour: ui.loadedHour ?? undefined,
    time: ui.playbackTime?.getTime(),
    flight: useFlightStore.getState().selectedFlightId ?? undefined,
    view: view ? { ...view, heading: (((view.heading ?? 0) % 360) + 360) % 360 } : undefined,
  });
  return `${window.location.origin}${window.location.pathname}${hash}`;
}

/** Shares through the system sheet on touch devices, otherwise copies the link. */
export function useShareCurrentView(): () => Promise<ShareResult> {
  return useCallback(async () => {
    const url = currentLink();
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (touch && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'AeroGlobe', url });
        return 'shared';
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      return 'copied';
    } catch {
      // No clipboard permission: the address bar still ends up holding a link that can be copied.
      window.history.replaceState(null, '', url);
      return 'failed';
    }
  }, []);
}

/** Runs `then` as soon as `ready` holds, checking after every store change. */
function when(ready: () => boolean, then: () => void): () => void {
  const stops: (() => void)[] = [];
  let done = false;
  let cancelled = false;
  const check = () => {
    if (done || !ready()) return;
    done = true;
    stops.forEach((stop) => stop());
    // Loading sets several values in a row; act once they have all been set.
    queueMicrotask(() => { if (!cancelled) then(); });
  };
  stops.push(useUiStore.subscribe(check), useFlightStore.subscribe(check), useGlobeApi.subscribe(check));
  check();
  return () => {
    done = true;
    cancelled = true;
    stops.forEach((stop) => stop());
  };
}

/** The first recording is in, and the clock has its range if it is going to get one. */
function isLoaded(): boolean {
  const hasRange = useUiStore.getState().timeWindow !== null || !useSettingsStore.getState().settings.projectMotion;
  return useFlightStore.getState().fleet !== null && hasRange;
}

/** Applies a shared view step by step as data and the globe become available. */
export function restoreSharedView(shared: SharedView): () => void {
  let cancel: () => void = () => undefined;
  let frame = 0;

  const showView = () => {
    const { flights, selectFlight } = useFlightStore.getState();
    if (shared.flight && flights.has(shared.flight)) {
      // This choice is the link's, not the visitor's, so a notice about the day or hour stays.
      const { missing } = useMissingFromLink.getState();
      selectFlight(shared.flight);
      useMissingFromLink.setState({ missing });
    } else if (shared.flight) reportMissing('flight', shared.flight);
    if (!shared.view) return;
    const { view } = shared;
    // Selecting a flight sends the camera to it; the sender's own framing comes after that.
    cancel = when(() => useGlobeApi.getState().api !== null, () => {
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => useGlobeApi.getState().api?.flyTo(view, 0));
      });
    });
  };

  const showTime = () => {
    const ui = useUiStore.getState();
    const range = ui.timeWindow;
    if (shared.time !== undefined && range) {
      // The link means one moment, so it opens on that moment, stopped.
      ui.setPlaybackPlaying(false);
      ui.seek(Math.min(range.end, Math.max(range.start, shared.time)));
    }
    showView();
  };

  forgetMissing();
  useUiStore.getState().setIntroOpen(false);
  cancel = when(isLoaded, () => {
    const ui = useUiStore.getState();
    const loadedDay = useCatalogStore.getState().dayDate;
    const requestedDay = ui.selectedDataDay ?? ui.dataDays[0]?.date;
    const day = shared.day && ui.dataDays.some(({ date }) => date === shared.day) ? shared.day : loadedDay;
    // A day that has since been replaced takes its hour and time with it.
    const sameRecording = !shared.day || day === shared.day;
    if (!sameRecording) reportMissing('day', shared.day!);
    const hour = sameRecording ? shared.hour ?? null : null;
    if (!sameRecording || (day === loadedDay && day === requestedDay && (hour === null || hour === ui.loadedHour))) {
      if (sameRecording) showTime();
      else showView();
      return;
    }
    const before = useFlightStore.getState().fleet;
    if (day && day !== requestedDay) ui.setSelectedDataDay(day);
    ui.setSelectedHour(hour);
    const askedDay = useUiStore.getState().selectedDataDay;
    if (shared.time !== undefined) ui.setPendingSeek({ time: new Date(shared.time), playing: false });
    cancel = when(() => useFlightStore.getState().fleet !== before && useUiStore.getState().pendingSeek === null, () => {
      const { loadedHour, timeWindow, seek, selectedHour, selectedDataDay } = useUiStore.getState();
      // The visitor chose another hour or day while the link's was loading.
      if (selectedHour !== hour || selectedDataDay !== askedDay) return;
      if (hour !== null && hour !== loadedHour) {
        reportMissing('hour', hour);
        // The time in the link belongs to the missing hour, so the one that is here opens as it would by itself.
        if (timeWindow) seek(openingTime(timeWindow));
      }
      showView();
    });
  });

  return () => {
    cancel();
    window.cancelAnimationFrame(frame);
  };
}

/** Restores the view in the address on load, and again when a new link is opened in the same tab. */
export function useRestoreSharedView(): void {
  useEffect(() => {
    let cancel: () => void = () => undefined;
    const restore = () => {
      cancel();
      const shared = decodeSharedView(window.location.hash);
      cancel = shared ? restoreSharedView(shared) : () => undefined;
    };
    restore();
    window.addEventListener('hashchange', restore);
    return () => {
      cancel();
      window.removeEventListener('hashchange', restore);
    };
  }, []);
}
