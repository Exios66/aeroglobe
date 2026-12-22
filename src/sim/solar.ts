import { horizonDipDegrees } from './atmosphere';
import { DEG, normalizeDegrees, toNormal } from './geodesy';

/**
 * Position of the Sun from the low-precision formulae in the Astronomical Almanac, good to about
 * 0.01 degrees between 1950 and 2050: far finer than the width of twilight on this globe.
 */
export function subsolarPoint(timeMs: number): [lonDeg: number, latDeg: number] {
  const n = timeMs / 86_400_000 + 2_440_587.5 - 2_451_545;
  const meanLongitude = normalizeDegrees(280.46 + 0.9856474 * n);
  const anomaly = normalizeDegrees(357.528 + 0.9856003 * n) * DEG;
  const ecliptic = (meanLongitude + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * DEG;
  const obliquity = (23.439 - 0.0000004 * n) * DEG;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(ecliptic)) / DEG;
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(ecliptic), Math.cos(ecliptic)) / DEG;
  const siderealTime = normalizeDegrees(280.46061837 + 360.98564736629 * n);
  const longitude = normalizeDegrees(rightAscension - siderealTime + 180) - 180;
  return [longitude, declination];
}

/** Height of the Sun's centre above level, in degrees, ignoring refraction. */
export function sunElevation(lonDeg: number, latDeg: number, timeMs: number): number {
  const place = toNormal(lonDeg, latDeg);
  const sun = toNormal(...subsolarPoint(timeMs));
  const sine = place[0] * sun[0] + place[1] * sun[1] + place[2] * sun[2];
  return Math.asin(Math.max(-1, Math.min(1, sine))) / DEG;
}

export type Daylight = 'day' | 'twilight' | 'night';

/** Refraction near the horizon plus the Sun's radius: sunset is when its centre is this far below. */
const SUNSET_ELEVATION = -0.833;

/**
 * Light as seen from an aircraft. A higher vantage point sees past the ground horizon, so the Sun
 * sets later: about 3.4 degrees later at 11 km.
 */
export function daylightAt(lonDeg: number, latDeg: number, altitudeM: number, timeMs: number): Daylight {
  const elevation = sunElevation(lonDeg, latDeg, timeMs) + horizonDipDegrees(altitudeM);
  if (elevation >= SUNSET_ELEVATION) return 'day';
  return elevation >= -6 ? 'twilight' : 'night';
}
