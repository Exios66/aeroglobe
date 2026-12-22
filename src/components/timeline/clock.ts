import type { ClockSetting } from '../../store/settingsStore';
import { clockZone, formatClock } from '../../utils/format';

/** "18:58 UTC". */
export function formatClockWithZone(timeMs: number, clock: ClockSetting, seconds = false): string {
  return `${formatClock(timeMs, clock, seconds)} ${clockZone(clock, timeMs)}`;
}

/** A plain duration for prose: "under a minute", "12 min", "1 h 5 min". */
export function formatSpan(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}
