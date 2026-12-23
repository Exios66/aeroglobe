import { cn } from '../../utils/cn';
import { THUMB } from './Slider';

type RangeSliderProps = {
  labels: [low: string, high: string];
  min: number;
  max: number;
  step: number;
  value: [number, number];
  /** Spoken value of each end, with its unit. */
  describe: (value: number) => string;
  onChange: (value: [number, number]) => void;
  /** CSS background of the chosen part of the track. */
  fill?: string;
};

/**
 * Two native range inputs on one track, so both ends work with a mouse, touch, arrow keys and a
 * screen reader. The thumbs may meet but never cross. The track is inset by half a thumb (10 px).
 */
export function RangeSlider({ labels, min, max, step, value: [low, high], describe, onChange, fill }: RangeSliderProps) {
  const percent = (value: number) => ((value - min) / (max - min)) * 100;
  const input = cn(
    'pointer-events-none absolute inset-0 h-full w-full appearance-none rounded-control bg-transparent',
    '[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:cursor-ew-resize',
    '[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:cursor-ew-resize',
    THUMB,
  );
  return (
    <div className="relative h-8">
      <div aria-hidden="true" className="absolute inset-x-2.5 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-line/25">
        <div
          className="h-full rounded-full bg-ink"
          style={{ marginLeft: `${percent(low)}%`, width: `${percent(high) - percent(low)}%`, background: fill }}
        />
      </div>
      <input
        type="range"
        aria-label={labels[0]}
        aria-valuetext={describe(low)}
        min={min}
        max={max}
        step={step}
        value={low}
        onChange={(event) => onChange([Math.min(Number(event.target.value), high), high])}
        // When both thumbs sit at the top, the lower one must be the one that can be picked up.
        className={cn(input, percent(low) > 50 && 'z-10')}
      />
      <input
        type="range"
        aria-label={labels[1]}
        aria-valuetext={describe(high)}
        min={min}
        max={max}
        step={step}
        value={high}
        onChange={(event) => onChange([low, Math.max(Number(event.target.value), low)])}
        className={input}
      />
    </div>
  );
}
