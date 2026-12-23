import { describe, expect, it } from 'vitest';
import {
  climbQuantity, compassPoint, countryName, formatAltitude, formatClock, formatDay, formatDistance, formatDuration,
  formatFlightCount, formatSpeed, formatUtcTime, formatZoneTime,
} from '../../src/utils/format';

describe('format utils', () => {
  it('formats altitude in either unit, with ground and unknown states', () => {
    expect(formatAltitude(10_668)).toBe('35,000 ft');
    expect(formatAltitude(10_668, 'metric')).toBe('10,670 m');
    expect(formatAltitude(0)).toBe('Ground');
    expect(formatAltitude(null)).toBe('Unknown');
  });

  it('formats speed, distance and heading', () => {
    expect(formatSpeed(250)).toBe('486 kt');
    expect(formatSpeed(250, 'metric')).toBe('900 km/h');
    expect(formatDistance(185_200)).toBe('100 nmi');
    expect(formatDistance(185_200, 'metric')).toBe('185 km');
    expect(compassPoint(90)).toBe('E');
    expect(compassPoint(359.7)).toBe('N');
  });

  it('signs a climb or descent but not level flight', () => {
    expect(climbQuantity(5.08)).toEqual({ value: '+1,000', unit: 'ft/min' });
    expect(climbQuantity(-5.08)).toEqual({ value: '−1,000', unit: 'ft/min' });
    expect(climbQuantity(-0.01)).toEqual({ value: '0', unit: 'ft/min' });
    expect(climbQuantity(-5.08, 'metric')).toEqual({ value: '−5.1', unit: 'm/s' });
  });

  it('formats counts, durations and countries', () => {
    expect(formatFlightCount(12_476)).toBe('12,476 aircraft');
    expect(formatDuration(40)).toBe('40 s');
    expect(formatDuration(720)).toBe('12 min');
    expect(formatDuration(3900)).toBe('1 h 05 min');
    expect(countryName('DE')).toBe('Germany');
    expect(countryName('')).toBe('');
  });

  it('formats the clock and the day in UTC or the local zone', () => {
    const instant = Date.UTC(2026, 10, 8, 18, 58, 4);
    expect(formatClock(instant, 'utc')).toBe('18:58');
    expect(formatClock(instant, 'utc', true)).toBe('18:58:04');
    const local = new Date(instant);
    expect(formatClock(instant, 'local')).toBe(`${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`);
    expect(formatDay(instant, 'utc')).toBe('8 Nov 2026');
    expect(formatClock(NaN)).toBe('--:--');
  });

  it('formats times in UTC, including offset timestamps', () => {
    expect(formatUtcTime('2026-10-12T08:45:00-05:00')).toBe('13:45 UTC');
    expect(formatUtcTime(0)).toBe('00:00 UTC');
    expect(formatUtcTime('invalid')).toBe('Unknown');
    expect(formatUtcTime(null)).toBe('Unknown');
  });

  it('formats airport-local times and admits when the zone is unknown', () => {
    expect(formatZoneTime('2026-10-12T13:45:00Z', 'America/New_York')).toBe('09:45');
    expect(formatZoneTime('2026-10-12T13:45:00Z', null)).toBeNull();
    expect(formatZoneTime('2026-10-12T13:45:00Z', 'Not/AZone')).toBeNull();
    expect(formatZoneTime('invalid', 'Europe/London')).toBeNull();
  });
});
