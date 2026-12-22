import type { Viewer } from 'cesium';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GlobeViewer } from '../../globe/GlobeViewer';
import { useGlobe } from '../../hooks/useGlobe';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { useRestoreSharedView } from '../../hooks/useShareLink';
import { useShortcuts } from '../../hooks/useShortcuts';
import { useApplyTheme } from '../../hooks/useTheme';
import { useFlightStore, useUiStore } from '../../store';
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
import { FeedProvider } from './feed';
import { Rail } from './Rail';
import './shell.css';
import { TopBar } from './TopBar';
import { ViewControls } from './ViewControls';

/** A pointer that travels this far has dragged the globe rather than clicked it. */
const DRAG_PX = 6;
/** React remounts the globe once in development; a viewer that stays away this long has failed. */
const NO_GLOBE_MS = 500;

/** The globe itself, kept apart so its many subscriptions never re-render the interface. */
function GlobeStage() {
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const failure = useRef(0);
  const press = useRef<{ x: number; y: number } | null>(null);
  useGlobe(viewer);

  const onReady = useCallback((next: Viewer | null) => {
    window.clearTimeout(failure.current);
    if (!next) {
      failure.current = window.setTimeout(() => {
        dismissBoot();
        // The title would cover the message that explains the missing globe.
        useUiStore.getState().setIntroOpen(false);
      }, NO_GLOBE_MS);
    }
    setViewer(next);
  }, []);
  useEffect(() => (viewer ? dismissBootWhenDrawn(viewer) : undefined), [viewer]);

  const explore = () => {
    if (useUiStore.getState().introOpen) useUiStore.getState().setIntroOpen(false);
  };
  return (
    <div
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
        <GlobeViewer onReady={onReady} />
      </ErrorBoundary>
    </div>
  );
}

/** Lays out the globe and the panels around it, each attached to a window edge. */
function Frame() {
  const drawer = useUiStore((state) => state.drawer);
  const touring = useUiStore((state) => state.tourStep !== null);
  const cardOpen = useFlightStore((state) => state.selectedFlightId !== null);
  const introOpen = useUiStore((state) => state.introOpen);
  const isMobile = useIsMobile();
  useApplyTheme();
  useShortcuts();
  useRestoreSharedView();

  return (
    <div
      className="shell relative h-dvh w-full overflow-hidden bg-space text-ink"
      data-drawer={drawer ?? undefined}
      data-card={cardOpen || undefined}
      data-tour={touring || undefined}
    >
      <Rail />
      <GlobeStage />
      <TopBar hideSearch={touring} />
      <Intro />
      <Tour />
      <Credits />
      {!(isMobile && (introOpen || touring)) && <ViewControls />}
      <TzHoverChip />
      <FlightList />
      <FilterPanel />
      <DisplayPanel />
      <LogbookPanel />
      {/* A phone has room for the tour's caption or the flight's sheet above the aircraft, not both. */}
      {!(isMobile && touring) && <FlightCard />}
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
