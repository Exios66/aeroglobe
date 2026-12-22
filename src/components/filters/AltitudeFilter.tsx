import { ALTITUDE_BIN_FT } from '../../search/traffic';
import { useSettingsStore, type Units } from '../../store';
import { ALTITUDE_MAX_FT, altitudeCss } from '../../theme/altitude';
import { altitudeQuantity } from '../../utils/format';
import { cn } from '../../utils/cn';
import { ALTITUDE_TONE } from '../ui/altitudeTone';
import { RangeSlider } from '../ui/RangeSlider';

type AltitudeFilterProps = {
  range: [number, number];
  /** Aircraft per 1,000 ft, after every other filter. */
  counts: Uint32Array;
  onChange: (range: [number, number]) => void;
};

const FT_TO_M = 0.3048;
const TICKS: Record<Units, number[]> = {
  aviation: [0, 10_000, 20_000, 30_000, 40_000],
  metric: [0, 3000, 6000, 9000, 12_000].map((metres) => metres / FT_TO_M),
};

function describe(feet: number, units: Units): string {
  if (feet <= 0) return 'the ground';
  const { value, unit } = altitudeQuantity(feet * FT_TO_M, units);
  return `${value} ${unit}`;
}

/** The range in words; an end at the limit of the scale is open. */
export function describeAltitudeRange([low, high]: [number, number], units: Units): string {
  const top = high >= ALTITUDE_MAX_FT;
  if (low <= 0) return top ? 'All altitudes' : `Up to ${describe(high, units)}`;
  return top ? `Above ${describe(low, units)}` : `${describe(low, units)} to ${describe(high, units)}`;
}

/** How the loaded aircraft are spread by altitude, with a range to keep. */
export function AltitudeFilter({ range, counts, onChange }: AltitudeFilterProps) {
  const units = useSettingsStore((state) => state.settings.units);
  const palette = useSettingsStore((state) => state.settings.altitudePalette);
  const tallest = Math.max(1, ...counts);
  const position = (feet: number) => `${(feet / ALTITUDE_MAX_FT) * 100}%`;

  return (
    <section aria-labelledby="filter-altitude" className="pb-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="filter-altitude" className="font-bold">Altitude</h3>
        <span className="figures text-[0.8125rem] text-muted">{describeAltitudeRange(range, units)}</span>
      </div>
      <div aria-hidden="true" className="relative mx-2.5 mt-3 h-20 border-b border-line/25">
        <svg viewBox={`0 0 ${counts.length} 100`} preserveAspectRatio="none" className={cn('h-full w-full', ALTITUDE_TONE)}>
          {Array.from(counts, (count, bin) => {
            const middle = (bin + 0.5) * ALTITUDE_BIN_FT;
            const height = count ? Math.max(1.5, (count / tallest) * 100) : 0;
            const kept = middle > range[0] && middle < range[1];
            return (
              <rect
                key={bin}
                x={bin + 0.1}
                y={100 - height}
                width={0.8}
                height={height}
                fill={kept ? altitudeCss(middle, palette) : 'rgb(var(--muted))'}
                opacity={kept ? 1 : 0.28}
              />
            );
          })}
        </svg>
        {range.map((feet, end) => (
          <span
            key={end}
            className="absolute -bottom-4 top-0 w-px bg-ink/50"
            style={{ left: position(feet), visibility: feet <= 0 || feet >= ALTITUDE_MAX_FT ? 'hidden' : 'visible' }}
          />
        ))}
      </div>
      <RangeSlider
        labels={['Minimum altitude', 'Maximum altitude']}
        min={0}
        max={ALTITUDE_MAX_FT}
        step={ALTITUDE_BIN_FT}
        value={range}
        describe={(feet) => describe(feet, units)}
        onChange={onChange}
      />
      <div aria-hidden="true" className="figures relative mx-2.5 h-4 text-xs text-muted">
        {TICKS[units].map((feet, i) => (
          <span key={feet} className={i === 0 ? 'absolute left-0' : 'absolute -translate-x-1/2 whitespace-nowrap'} style={{ left: position(feet) }}>
            {altitudeQuantity(feet * FT_TO_M, units).value}
            {i === TICKS[units].length - 1 && ` ${altitudeQuantity(0, units).unit}`}
          </span>
        ))}
      </div>
    </section>
  );
}
