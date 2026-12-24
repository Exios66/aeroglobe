import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { TimeWindow } from '../../sim/timeWindow';
import type { ClockSetting } from '../../store/settingsStore';
import { cn } from '../../utils/cn';
import { formatClock } from '../../utils/format';
import { formatClockWithZone } from './clock';
import { HOUR_MS, populatedHours, ticks, type TrackScale } from './scale';
import './timeline.css';

interface ScrubTrackProps {
  scale: TrackScale | null;
  range: TimeWindow | null;
  time: number;
  /** What the solid part of the track holds: "recorded", or "simulated" for generated data. */
  observedAs: string;
  /** Whether `time` lies past the last observation. */
  projected: boolean;
  clock: ClockSetting;
  /** Glide between clock reports instead of stepping. */
  smooth: boolean;
  hours: number[];
  loadedHour: number | null;
  /** For phones: a lower track without the words above it. */
  compact?: boolean;
  onHour: (hour: number) => void;
  /** `held` is true while the pointer keeps hold of the playhead. */
  onSeek: (time: number, held: boolean) => void;
  onHold: () => void;
  onRelease: () => void;
}

/** Pixel sizes of the drawing: its height, where the line runs, and the room for bars or words above it. */
const FULL = { height: 52, line: 38, above: 26, spread: 9 };
const COMPACT = { height: 30, line: 20, above: 11, spread: 6 };

/** Room for the word before the projection, and for the projection's own words with their warning. */
const NAME_PX = 120;
const WARNING_PX = 200;
/** Room for the word "Projected" alone. */
const PROJECTED_WORD_PX = 56;

/** Observed width of an element, with a sensible value before the first measurement. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * The time track. Recorded time is a solid line. Projected time is a hatched band that widens as
 * the projection ages, because an aircraft's true position becomes less certain.
 */
export function ScrubTrack({
  scale, range, time, observedAs, projected, clock, smooth, hours, loadedHour, compact = false, onHour, onSeek, onHold, onRelease,
}: ScrubTrackProps) {
  const id = useId();
  const { height, line, above, spread: widening } = compact ? COMPACT : FULL;
  const [ref, width] = useWidth<HTMLDivElement>();
  const held = useRef(false);
  const x = (value: number) => (scale ? ((value - scale.start) / (scale.end - scale.start)) * width : 0);
  const showsProjection = range !== null && range.end > range.recordedEnd;
  const isDay = scale !== null && scale.day !== null;
  const tallest = Math.max(...hours, 1);

  const release = () => {
    if (!held.current) return;
    held.current = false;
    onRelease();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!scale) return;
    const step = isDay ? 60_000 : 10_000;
    const moves: Record<string, number> = {
      ArrowRight: time + step, ArrowUp: time + step, ArrowLeft: time - step, ArrowDown: time - step,
      PageUp: time + step * 30, PageDown: time - step * 30, Home: scale.start, End: scale.end,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    onSeek(Math.min(scale.end, Math.max(scale.start, target)), false);
  };

  // The loaded hour is drawn at full strength and the rest of the day behind it.
  const recordedSpans: [start: number, end: number, loaded: boolean][] = isDay
    ? populatedHours(hours).map((hour) => [scale.day! + hour * HOUR_MS, scale.day! + (hour + 1) * HOUR_MS, hour === loadedHour])
    : range ? [[range.start, range.recordedEnd, true]] : [];

  const from = range ? x(range.recordedEnd) : 0;
  const to = range ? x(range.end) : 0;
  const now = Math.min(to, Math.max(from, x(time)));
  const roomForWarning = width - Math.max(from, NAME_PX) >= WARNING_PX;
  const wordGap = roomForWarning ? 20 : 8;
  const spread = (at: number) => 3 + (to > from ? ((at - from) / (to - from)) * widening : 0);
  const wedge = (a: number, b: number) => `M${a} ${line - spread(a)}L${b} ${line - spread(b)}V${line + spread(b)}L${a} ${line + spread(a)}Z`;

  return (
    <div ref={ref} className="relative min-w-0 flex-1 select-none" style={{ height: height + 18 }}>
      {isDay && (
        <div role="group" aria-label="Traffic by hour">
          {hours.map((aircraft, hour) => {
            // A simulated hour also holds parked aircraft, which its count leaves out.
            const label = `${String(hour).padStart(2, '0')}:00 UTC, ${aircraft.toLocaleString('en-GB')} aircraft${observedAs === 'simulated' ? ' flying' : ''}`;
            const left = x(scale.day! + hour * HOUR_MS);
            return (
              <button
                key={hour}
                type="button"
                disabled={aircraft === 0}
                aria-pressed={loadedHour === hour}
                aria-label={label}
                title={label}
                onClick={() => onHour(hour)}
                className="group absolute top-0 disabled:cursor-default"
                style={{ left, width: x(scale.day! + (hour + 1) * HOUR_MS) - left, height: above + 2 }}
              >
                <span
                  className={cn(
                    'absolute inset-x-px bottom-0 transition-colors',
                    loadedHour === hour ? 'bg-recorded' : aircraft ? 'bg-recorded/35 group-hover:bg-recorded/60' : 'bg-line/15',
                  )}
                  style={{ height: aircraft ? Math.max(4, (aircraft / tallest) * above) : 1 }}
                />
              </button>
            );
          })}
        </div>
      )}

      {!isDay && !compact && range && (
        <div aria-hidden="true" className="absolute inset-x-0 top-1 flex whitespace-nowrap text-xs" style={{ gap: wordGap }}>
          <span
            className="shrink-0 text-recorded"
            style={{ minWidth: showsProjection ? Math.max(0, from - wordGap) : undefined }}
          >
            {observedAs.charAt(0).toUpperCase() + observedAs.slice(1)}
          </span>
          {showsProjection && width - from >= PROJECTED_WORD_PX && (
            <span className="text-projected">{roomForWarning ? 'Projected, less certain with time' : 'Projected'}</span>
          )}
        </div>
      )}

      <svg aria-hidden="true" width={width} height={height} className="pointer-events-none absolute left-0 top-0 overflow-visible">
        <defs>
          <pattern id={`${id}hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-55)">
            <rect width="7" height="2.4" className="fill-projected" />
          </pattern>
        </defs>
        <line x1={0} x2={width} y1={line} y2={line} className="stroke-line/25" />
        {recordedSpans.map(([start, end, loaded]) => (
          <rect
            key={start}
            x={x(start)}
            y={line - 3}
            width={Math.max(3, x(end) - x(start))}
            height={6}
            className={cn('fill-recorded', !loaded && 'opacity-50')}
          />
        ))}
        {showsProjection && (
          <>
            <path d={wedge(from, to)} fill={`url(#${id}hatch)`} opacity={0.42} />
            {projected && <path d={wedge(from, now)} fill={`url(#${id}hatch)`} />}
            <path d={`M${from} ${line - spread(from)}L${to} ${line - spread(to)}M${from} ${line + spread(from)}L${to} ${line + spread(to)}`} className="stroke-projected/50" />
          </>
        )}
      </svg>

      <div aria-hidden="true" className="figures absolute inset-x-0 text-[0.6875rem] leading-none text-muted" style={{ top: height + 4 }}>
        {scale && ticks(scale, width).map((tick) => {
          const at = x(tick);
          return (
            <span
              key={tick}
              className={cn('absolute', at < 16 ? '' : at > width - 16 ? '-translate-x-full' : '-translate-x-1/2')}
              style={{ left: at }}
            >
              {formatClock(tick, clock, scale.end - scale.start < 5 * 60_000)}
            </span>
          );
        })}
      </div>

      <input
        type="range"
        aria-label="Playback timeline"
        aria-valuetext={scale ? `${formatClockWithZone(time, clock)}, ${projected ? 'projected' : observedAs}` : 'No recording loaded'}
        className="scrub-input"
        style={{ top: line - 14, height: 40 }}
        min={scale?.start ?? 0}
        max={scale?.end ?? 1}
        step={1000}
        value={scale ? time : 0}
        disabled={!scale}
        onKeyDown={onKeyDown}
        onPointerDown={() => {
          held.current = true;
          onHold();
          window.addEventListener('pointerup', release, { once: true });
          window.addEventListener('pointercancel', release, { once: true });
        }}
        onChange={(event) => onSeek(Number(event.currentTarget.value), held.current)}
      />

      {scale && (
        <div
          aria-hidden="true"
          className={cn('playhead pointer-events-none absolute top-0 will-change-transform', smooth && 'transition-transform duration-[250ms] ease-linear')}
          style={{ height: height, transform: `translateX(${x(time)}px)` }}
        >
          <span className={cn('absolute -left-px bottom-0 w-0.5 bg-ink', isDay || compact ? 'top-0' : 'top-6')} />
          <span
            className={cn('playhead-grip absolute -left-[7px] h-3.5 w-3.5 rounded-full border-2 border-ink', projected ? 'bg-projected' : 'bg-recorded')}
            style={{ top: line - 7 }}
          />
        </div>
      )}
    </div>
  );
}
