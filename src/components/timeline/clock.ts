import type { ClockSetting } from '../../store/settingsStore';

const zone = (clock: ClockSetting) => (clock === 'utc' ? 'UTC' : undefined);

/** Wall-clock time, "18:58" or "18:58:33", in UTC or the visitor's own zone. */
export function formatClock(timeMs: number, clock: ClockSetting, seconds = false): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone(clock),
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hourCycle: 'h23',
  }).format(timeMs);
}

/** "8 Nov 2026" on the same clock. */
export function formatDay(timeMs: number, clock: ClockSetting, month: 'short' | 'long' = 'short'): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone(clock), day: 'numeric', month, year: 'numeric' }).format(timeMs);
}

/** "UTC", or the short name of the visitor's zone at that moment. */
export function zoneLabel(timeMs: number, clock: ClockSetting): string {
  if (clock === 'utc') return 'UTC';
  return new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' }).formatToParts(timeMs)
    .find((part) => part.type === 'timeZoneName')?.value ?? 'local';
}

/** "18:58 UTC". */
export function formatClockWithZone(timeMs: number, clock: ClockSetting, seconds = false): string {
  return `${formatClock(timeMs, clock, seconds)} ${zoneLabel(timeMs, clock)}`;
}

/** A plain duration for prose: "under a minute", "12 min", "1 h 5 min". */
export function formatSpan(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}
