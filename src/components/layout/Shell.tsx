import type { Viewer } from 'cesium';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GlobeViewer } from '../../globe/GlobeViewer';
import { useGlobe } from '../../hooks/useGlobe';
import { useGlobeKeys } from '../../hooks/useGlobeKeys';
import { useIsMobile, useOnePanel } from '../../hooks/useMediaQuery';
import { useRestoreSharedView } from '../../hooks/useShareLink';
import { useShortcuts } from '../../hooks/useShortcuts';
import { useApplyTheme } from '../../hooks/useTheme';
import { useFlightStore, useUiStore } from '../../store';
import { AboutPanel } from '../about/AboutPanel';
import { DisplayPanel } from '../display/DisplayPanel';
import { FilterPanel } from '../filters/FilterPanel';
import { FlightCard } from '../flight/FlightCard';
import { FlightList } from '../flight/FlightList';
import { TzHoverChip } from '../globe/TzHoverChip';
import { Intro } from '../intro/Intro';
import { Tour } from '../intro/Tour';
import { LogbookPanel } from '../logbook/LogbookPanel';
import { TimeScrubber } from '../timeline/TimeScrubber';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { dismissBoot, dismissBootWhenDrawn } from './boot';
import { Credits } from './Credits';
import { sourceKind, type SourceKind } from './describePicture';
import { FeedProvider, useFeed } from './feed';
import { Rail } from './Rail';
import './shell.css';
import { TopBar } from './TopBar';
import { ViewControls } from './ViewControls';

/** A pointer that travels this far has dragged the globe rather than clicked it. */
const DRAG_PX = 6;
/** React remounts the globe once in development; a viewer that stays away this long has failed. */
const NO_GLOBE_MS = 500;

const GLOBE_NAME: Record<SourceKind, string> = {
  live: 'Globe of live aircraft',
  recording: 'Globe of recorded aircraft',
  simulated: 'Globe of simulated aircraft',
  unknown: 'Globe of aircraft',
};

/** The opening title makes way once the visitor moves the globe. */
const explore = () => {
  if (useUiStore.getState().introOpen) useUiStore.getState().setIntroOpen(false);
};

/** The globe itself, kept apart so its many subscriptions never re-render the interface. */
function GlobeStage() {
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const failure = useRef(0);
  const press = useRef<{ x: number; y: number } | null>(null);
  const { source, stale } = useFeed();
  const recordedEnd = useUiStore((state) => state.timeWindow?.recordedEnd ?? null);
  const onKeyDown = useGlobeKeys(explore);
  useGlobe(viewer);

  const onReady = useCallback((next: Viewer | null) => {
    window.clearTimeout(failure.current);
    if (!next) {
      failure.current = window.setTimeout(() => {
        dismissBoot();
        useUiStore.getState().setGlobeFailed();
      }, NO_GLOBE_MS);
    }
    setViewer(next);
  }, []);
  useEffect(() => (viewer ? dismissBootWhenDrawn(viewer) : undefined), [viewer]);

  return (
    <main
      className="globe-area"
      onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY }; }}
      onPointerMove={(event) => {
        if (!press.current || !event.buttons) return;
        if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > DRAG_PX) explore();
      }}
      onWheel={explore}
    >
      <ErrorBoundary
        fallback={(
          <p role="alert" className="grid h-full place-items-center px-6 text-center text-muted">
            The globe stopped working. Reload the page to start it again.
          </p>
        )}
      >
        <GlobeViewer
          label={`${GLOBE_NAME[sourceKind(source, stale, recordedEnd)]}. Arrow keys turn it, plus and minus zoom.`}
          onKeyDown={onKeyDown}
          onReady={onReady}
        />
      </ErrorBoundary>
    </main>
  );
}

/** Lays out the globe and the panels around it, each attached to a window edge. */
function Frame() {
  const drawer = useUiStore((state) => state.drawer);
  const touring = useUiStore((state) => state.tourStep !== null);
  const selected = useFlightStore((state) => state.selectedFlightId !== null && state.flights.has(state.selectedFlightId));
  const introOpen = useUiStore((state) => state.introOpen);
  const isMobile = useIsMobile();
  const onePanel = useOnePanel();
  const cardOpen = selected && !(onePanel && (drawer || touring));
  useApplyTheme();
  useShortcuts();
  useRestoreSharedView();

  // Where only one panel fits, choosing an aircraft swaps the drawer for its card.
  useEffect(() => (onePanel ? useFlightStore.subscribe(({ selectedFlightId }, before) => {
    if (selectedFlightId && selectedFlightId !== before.selectedFlightId) useUiStore.getState().setDrawer(null);
  }) : undefined), [onePanel]);

  return (
    <div
      className="shell relative h-dvh w-full overflow-clip bg-space text-ink"
      data-drawer={drawer ?? undefined}
      data-card={cardOpen || undefined}
      data-intro={introOpen || undefined}
      data-tour={touring || undefined}
    >
      <Rail />
      <GlobeStage />
      <TopBar hideSearch={touring} />
      <Intro />
      <Tour />
      <Credits />
      {!(isMobile && (introOpen || touring || drawer || cardOpen)) && <ViewControls />}
      <TzHoverChip />
      <FlightList />
      <FilterPanel />
      <DisplayPanel />
      <LogbookPanel />
      <AboutPanel />
      {!(onePanel && touring) && <FlightCard />}
      <TimeScrubber />
    </div>
  );
}

/** The whole application: data loading around the frame. */
export function Shell() {
  return (
    <FeedProvider>
      <Frame />
    </FeedProvider>
  );
}
