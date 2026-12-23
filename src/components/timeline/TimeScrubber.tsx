import { useMemo, useRef, useState } from 'react';
import { useIsMobile, useMediaQuery, useReducedMotion } from '../../hooks/useMediaQuery';
import { openingTime } from '../../sim/insights';
import { useCatalogStore, useSettingsStore, useUiStore } from '../../store';
import { cn } from '../../utils/cn';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../../utils/playback';
import { sourceKind, type SourceKind } from '../layout/describePicture';
import { useFeed } from '../layout/feed';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import { Segmented } from '../ui/Segmented';
import { AltitudeLegend } from './AltitudeLegend';
import { clockZone, formatClock, formatDay } from '../../utils/format';
import { resolveSeek, trackScale } from './scale';
import { ScrubTrack } from './ScrubTrack';
import { startOver } from './startOver';

/** What the days on offer hold, by the catalog's name for their source. */
const DAY_KIND: Record<string, string> = { opensky: 'recorded', adsblol: 'recorded', fixtures: 'simulated', simulated: 'simulated' };

/** What the solid part of the track holds. Live positions, too, are recorded as they arrive. */
const OBSERVED_AS: Record<SourceKind, string> = {
  live: 'recorded', recording: 'recorded', simulated: 'simulated', unknown: 'source not stated',
};

/** Starts or pauses the clock; at the end, with no later hour to run into, it starts over. */
export function togglePlayback(): void {
  const { playbackPlaying, setPlaybackPlaying, playbackTime, timeWindow, globeFailed, loadedHour, dayHours } = useUiStore.getState();
  if (!timeWindow || globeFailed) return;
  const atEnd = !playbackTime || playbackTime.getTime() >= timeWindow.end;
  const runsOn = loadedHour !== null && (dayHours[loadedHour + 1] ?? 0) > 0;
  if (!playbackPlaying && atEnd && !runsOn) startOver();
  else setPlaybackPlaying(!playbackPlaying);
}

/** True while an hour other than the one on the globe has been asked for. */
function isLeaving({ selectedHour, loadedHour }: { selectedHour: number | null; loadedHour: number | null }): boolean {
  return selectedHour !== null && selectedHour !== loadedHour;
}

/** Moves to a time anywhere on the track, loading another hour of the day when it is needed. */
function goTo(time: number, playing: boolean): void {
  const ui = useUiStore.getState();
  const scale = trackScale(ui.timeWindow, ui.dayHours, useCatalogStore.getState().dayDate);
  if (!scale) return;
  const target = resolveSeek(time, scale, ui.timeWindow, ui.dayHours, ui.loadedHour);
  const hour = target.hour ?? (isLeaving(ui) ? ui.loadedHour : null);
  if (hour === null) {
    ui.setPendingSeek(null);
    ui.seek(target.time);
    return;
  }
  ui.setSelectedHour(hour);
  ui.setPendingSeek({ time: new Date(target.time), playing });
}

/**
 * The time dock: the clock, the track, playback controls and the altitude scale. It always covers
 * the whole recording and any projection past it; the store's clock is the only state it changes.
 */
export function TimeScrubber() {
  const range = useUiStore((state) => state.timeWindow);
  const playbackTime = useUiStore((state) => state.playbackTime);
  const pendingSeek = useUiStore((state) => state.pendingSeek);
  const playing = useUiStore((state) => state.playbackPlaying);
  const globeFailed = useUiStore((state) => state.globeFailed);
  const speed = useUiStore((state) => state.playbackSpeed);
  const setSpeed = useUiStore((state) => state.setPlaybackSpeed);
  const days = useUiStore((state) => state.dataDays);
  const hours = useUiStore((state) => state.dayHours);
  const loadedHour = useUiStore((state) => state.loadedHour);
  const selectedDay = useUiStore((state) => state.selectedDataDay);
  const setSelectedDay = useUiStore((state) => state.setSelectedDataDay);
  const clock = useSettingsStore((state) => state.settings.clock);
  const loop = useSettingsStore((state) => state.settings.loop);
  const setSettings = useSettingsStore((state) => state.setSettings);
  const isMobile = useIsMobile();
  const reducedMotion = useReducedMotion();
  /** Where the playhead is held during a drag that has not reached its hour's file yet. */
  const [draft, setDraft] = useState<number | null>(null);
  const [holding, setHolding] = useState(false);
  const drag = useRef<{ resume: boolean; draft: number | null }>({ resume: false, draft: null });

  // The day on the globe, which the chosen one replaces once it has loaded.
  const date = useCatalogStore((state) => state.dayDate);
  const { source, stale, isLoading } = useFeed();
  const narrow = useMediaQuery('(max-width: 359px)');
  const observedAs = OBSERVED_AS[sourceKind(source, stale, range?.recordedEnd ?? null)];
  const scale = useMemo(() => trackScale(range, hours, date), [range, hours, date]);
  // A time still waiting for its file is shown ahead of it, when it lies on this track.
  const awaited = isLoading && scale && pendingSeek ? pendingSeek.time.getTime() : null;
  const ahead = draft ?? (awaited !== null && awaited >= scale!.start && awaited <= scale!.end ? awaited : null);
  const reported = ahead ?? playbackTime?.getTime() ?? (range ? openingTime(range) : null);
  const time = reported !== null && scale ? Math.min(scale.end, Math.max(scale.start, reported)) : reported;
  const projected = range !== null && time !== null && time > range.recordedEnd && time <= range.end;

  const onSeek = (target: number, held: boolean) => {
    const ui = useUiStore.getState();
    const loaded = !scale || scale.day === null || (range && target >= range.start && target <= range.end);
    if (held && !loaded) {
      // Files are fetched once the playhead is let go, not for every hour it passes.
      drag.current.draft = target;
      setDraft(target);
      return;
    }
    drag.current.draft = null;
    setDraft(null);
    goTo(target, ui.playbackPlaying);
  };

  const onHold = () => {
    drag.current = { resume: useUiStore.getState().playbackPlaying, draft: null };
    setHolding(true);
    useUiStore.getState().setPlaybackPlaying(false);
  };

  const onRelease = () => {
    const { resume, draft: target } = drag.current;
    setHolding(false);
    setDraft(null);
    if (target !== null) goTo(target, resume);
    else if (resume) useUiStore.getState().setPlaybackPlaying(true);
  };

  const onHour = (hour: number) => {
    const ui = useUiStore.getState();
    ui.setPendingSeek(null);
    if (loadedHour !== hour || !date || isLeaving(ui)) {
      ui.setSelectedHour(hour);
      return;
    }
    const start = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00.000Z`);
    ui.seek(range ? Math.min(range.end, Math.max(range.start, start)) : start);
  };

  const showSeconds = speed <= 10 || (range !== null && range.end - range.start < 5 * 60_000);
  const [clockMain, clockSeconds] = time === null
    ? ['--:--', '']
    : [formatClock(time, clock), showSeconds ? formatClock(time, clock, true).slice(5) : ''];

  const track = (
    <ScrubTrack
      scale={scale}
      range={range}
      time={time ?? 0}
      observedAs={observedAs}
      projected={projected}
      clock={clock}
      smooth={playing && !holding && !reducedMotion}
      hours={hours}
      loadedHour={loadedHour}
      compact={isMobile}
      onHour={onHour}
      onSeek={onSeek}
      onHold={onHold}
      onRelease={onRelease}
    />
  );

  const playButton = (
    <button
      type="button"
      aria-label={playing ? 'Pause' : 'Play'}
      title={globeFailed ? 'Playback needs the globe' : playing ? 'Pause (space)' : 'Play (space)'}
      disabled={!range || globeFailed}
      onClick={togglePlayback}
      className="grid h-full w-[4.5rem] shrink-0 place-items-center border-r border-line/15 text-ink transition hover:bg-raised/70 focus-visible:-outline-offset-4 disabled:cursor-not-allowed disabled:opacity-40 max-md:h-11 max-md:w-11 max-md:rounded-control max-md:border-0"
    >
      <Icon name={playing ? 'pause' : 'play'} size={isMobile ? 24 : 30} />
    </button>
  );

  const clockFace = (
    <div className={cn('display figures whitespace-nowrap text-[1.75rem] leading-none max-md:text-xl', projected ? 'text-projected' : 'text-ink')}>
      {clockMain}
      {clockSeconds && <span className="text-[0.6em] opacity-75">{clockSeconds}</span>}
      <span className="ml-1.5 font-sans text-xs font-normal tracking-normal text-muted">
        {time !== null && clockZone(clock, time)}
      </span>
    </div>
  );

  const dayPicker = days.length > 1 ? (
    <select
      aria-label="Dataset day"
      value={selectedDay ?? days[0].date}
      onChange={(event) => setSelectedDay(event.target.value)}
      className="-ml-1 h-7 min-w-0 max-w-[11.5rem] cursor-pointer rounded-control bg-transparent px-0 text-xs text-muted transition hover:text-ink [&>option]:bg-panel [&>option]:text-ink"
    >
      {days.map((day) => (
        <option key={day.date} value={day.date}>
          {[
            formatDay(Date.parse(`${day.date}T12:00:00Z`), 'utc').slice(0, narrow ? -5 : undefined),
            DAY_KIND[day.source],
          ].filter(Boolean).join(', ')}
        </option>
      ))}
    </select>
  ) : (
    <div className="h-7 text-xs leading-7 text-muted">{time !== null && formatDay(time, clock)}</div>
  );

  const toRecording = (
    <IconButton
      icon="latest"
      label="Go to recording"
      className="-scale-x-100"
      disabled={!projected}
      onClick={() => range && useUiStore.getState().seek(range.recordedEnd)}
    />
  );
  const loopToggle = (
    <IconButton icon="loop" label="Loop" aria-pressed={loop} onClick={() => setSettings({ loop: !loop })} />
  );

  if (isMobile) {
    return (
      <section aria-label="Time" data-dock className="surface absolute inset-x-0 bottom-[calc(var(--rail)+env(safe-area-inset-bottom))] z-20 h-dock border-t border-line/15 px-3">
        <div className="flex h-9 items-center gap-2 pt-1">
          <div className="flex-1 shrink-0">{clockFace}</div>
          {days.length > 1 && dayPicker}
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value) as PlaybackSpeed)}
            className="h-8 rounded-control bg-transparent text-xs text-muted [&>option]:bg-panel [&>option]:text-ink"
          >
            {PLAYBACK_SPEEDS.map((value) => <option key={value} value={value}>{`${value}×`}</option>)}
          </select>
        </div>
        <div className="flex items-start gap-1">
          <div className="-ml-2">{playButton}</div>
          {track}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Time" data-dock className="surface absolute bottom-0 left-rail right-0 z-30 flex h-dock items-center border-t border-line/15">
      {playButton}
      <div className="flex w-[11.5rem] shrink-0 flex-col justify-center pl-5">
        {clockFace}
        <div className="mt-1.5">{dayPicker}</div>
      </div>
      <div className="flex min-w-0 flex-1 px-4 pt-2">{track}</div>
      <div className="flex shrink-0 items-center gap-1 px-2">
        <Segmented
          label="Playback speed"
          labelHidden
          value={speed}
          options={PLAYBACK_SPEEDS.map((value) => ({ value, label: `${value}×`, title: `${value} seconds of flight each second` }))}
          onChange={setSpeed}
          className="mr-1"
        />
        {loopToggle}
        {toRecording}
      </div>
      <AltitudeLegend className="mr-6 w-44 shrink-0 border-l border-line/15 pl-5 pr-3 max-[1180px]:hidden" />
    </section>
  );
}
