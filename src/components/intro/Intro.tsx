import { useEffect, useState } from 'react';
import type { SkyInsights } from '../../sim/insights';
import { useFlightStore, useSettingsStore, useUiStore } from '../../store';
import type { ClockSetting } from '../../store/settingsStore';
import { cn } from '../../utils/cn';
import { sourceKind, sourceName, type SourceKind } from '../layout/describePicture';
import { useFeed } from '../layout/feed';
import { formatDay } from '../../utils/format';
import { formatClockWithZone } from '../timeline/clock';
import { Button } from '../ui/Button';
import './intro.css';
import { useSkyInsights } from './useSkyInsights';

export const INTRO_SEEN_KEY = 'aeroglobe.intro.seen';
const LEAVE_MS = 250;

function wasSeen(): boolean {
  try {
    return window.sessionStorage.getItem(INTRO_SEEN_KEY) !== null;
  } catch {
    return false;
  }
}

function rememberSeen(): void {
  try {
    window.sessionStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    // Without storage the title simply shows again after a reload.
  }
}

/** The opening words, true for whichever kind of data is loaded. */
export function introCopy(
  { airborne, time }: Pick<SkyInsights, 'airborne' | 'time'>,
  kind: SourceKind,
  recorder: string | null,
  projects: boolean,
  playing: boolean,
  clock: ClockSetting,
): { headline: string; support: string } {
  const at = formatClockWithZone(time, clock);
  const day = formatDay(time, clock, 'long');
  const aircraft = `${airborne.toLocaleString('en-GB')} aircraft`;
  const onward = projects
    ? ' Motion from there on is projected from each aircraft’s last heading and speed.'
    : playing ? ' The recording is playing on from there.' : ' Press play to watch it unfold.';
  if (kind === 'live') {
    return {
      headline: `${aircraft} ${airborne === 1 ? 'is' : 'are'} in the sky right now.`,
      support: `Positions arrive from ${recorder}. Between reports, each aircraft is carried along its last heading and speed.`,
    };
  }
  if (kind === 'simulated') {
    return {
      headline: `${aircraft} in a simulated sky at ${at}.`,
      support: 'This is a sample day. Its tracks were generated, not observed, so that everything here can be tried without a recording.',
    };
  }
  return {
    headline: `${aircraft} ${airborne === 1 ? 'was' : 'were'} in the sky at ${at}.`,
    support: `${recorder ?? 'An unnamed source'} recorded ${airborne === 1 ? 'its position' : 'their positions'} on ${day}.${onward}`,
  };
}

/**
 * The opening title. It leaves for good, this session, once the visitor starts the tour, opens a
 * drawer, selects an aircraft or moves the globe.
 */
export function Intro() {
  const open = useUiStore((state) => state.introOpen);
  const setIntroOpen = useUiStore((state) => state.setIntroOpen);
  const setTourStep = useUiStore((state) => state.setTourStep);
  const busy = useUiStore((state) => state.drawer !== null);
  const selected = useFlightStore((state) => state.selectedFlightId !== null);
  const clock = useSettingsStore((state) => state.settings.clock);
  const range = useUiStore((state) => state.timeWindow);
  const playing = useUiStore((state) => state.playbackPlaying);
  const { source, stale } = useFeed();
  const [seen] = useState(wasSeen);
  const [mounted, setMounted] = useState(open && !seen);
  const insights = useSkyInsights(mounted);

  useEffect(() => {
    if (open && (seen || busy || selected)) setIntroOpen(false);
  }, [open, seen, busy, selected, setIntroOpen]);

  useEffect(() => {
    if (open) return undefined;
    rememberSeen();
    const timer = window.setTimeout(() => setMounted(false), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  const explore = () => {
    setIntroOpen(false);
    // This button is about to go, and the globe is what there is to explore: its keys work from here.
    document.querySelector<HTMLElement>('[role="application"]')?.focus({ preventScroll: true });
  };

  if (!mounted || !insights) return null;
  const { headline, support } = introCopy(
    insights,
    sourceKind(source, stale, range?.recordedEnd ?? null),
    sourceName(source),
    range !== null && range.end > range.recordedEnd,
    playing,
    clock,
  );

  return (
    <section
      aria-label="Introduction"
      className={cn('intro over-globe pointer-events-none absolute z-10 transition-opacity duration-200', !open && 'opacity-0')}
    >
      <h2 className="intro-headline display figures text-balance text-ink">
        <span className="intro-rise">{headline}</span>
      </h2>
      <p className="intro-support intro-rise mt-4 text-[0.9375rem] text-ink/80" style={{ animationDelay: '160ms' }}>{support}</p>
      <div className={cn('intro-actions intro-rise', open && 'pointer-events-auto w-fit')} style={{ animationDelay: '260ms' }}>
        <Button variant="primary" className="min-h-11 px-5 text-sm" onClick={() => setTourStep(0)}>Take the tour</Button>
        <Button className="min-h-11 bg-space/40 px-5 text-sm" onClick={explore}>Explore on your own</Button>
      </div>
    </section>
  );
}
