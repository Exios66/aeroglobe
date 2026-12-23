import { useTheme } from '../../hooks/useTheme';
import { useSettingsStore } from '../../store';
import { ALTITUDE_MAX_FT, altitudeGradient } from '../../theme/altitude';
import { cn } from '../../utils/cn';

const FT_PER_M = 3.28084;
const MARKS = {
  aviation: [[0, '0'], [20_000, '20,000'], [40_000, '40,000 ft']],
  metric: [[0, '0'], [5_000 * FT_PER_M, '5,000'], [10_000 * FT_PER_M, '10,000 m']],
} as const;

/** The altitude scale that colours every aircraft, trail and chart. */
export function AltitudeLegend({ className }: { className?: string }) {
  const palette = useSettingsStore((state) => state.settings.altitudePalette);
  const units = useSettingsStore((state) => state.settings.units);
  const theme = useTheme();
  return (
    <figure className={cn('min-w-0', className)} aria-label="Colour by altitude, low to high">
      <figcaption className="mb-1.5 text-xs text-muted">Altitude</figcaption>
      <div className="h-1.5" style={{ background: altitudeGradient(palette, theme) }} />
      <div className="figures relative mt-1 h-4 text-[0.6875rem] text-muted">
        {MARKS[units].map(([ft, label]) => (
          <span
            key={label}
            className={cn('absolute whitespace-nowrap', ft > 0 && '-translate-x-1/2')}
            style={{ left: `${(ft / ALTITUDE_MAX_FT) * 100}%` }}
          >
            {label}
          </span>
        ))}
      </div>
    </figure>
  );
}
