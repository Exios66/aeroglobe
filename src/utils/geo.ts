import { ALTITUDE_MAX_FT } from '../theme/altitude';
import type { RegionCode } from '../types/filters';
import { REGION_OUTLINES } from './constants';

const EARTH_RADIUS_KM = 6371;

export function haversineDistance(
  [lon1, lat1]: [number, number],
  [lon2, lat2]: [number, number],
): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

export function greatCirclePoints(
  origin: [number, number],
  destination: [number, number],
  count = 64,
): [number, number][] {
  if (count <= 2) {
    return [origin, destination];
  }

  const toRad = (value: number) => (value * Math.PI) / 180;
  const toDeg = (value: number) => (value * 180) / Math.PI;

  const [lon1, lat1] = origin.map(toRad) as [number, number];
  const [lon2, lat2] = destination.map(toRad) as [number, number];

  const delta = 2 * Math.asin(
    Math.sqrt(
      Math.sin((lat2 - lat1) / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2,
    ),
  );

  if (delta === 0) {
    return Array.from({ length: count }, () => origin);
  }

  return Array.from({ length: count }, (_, index) => {
    const fraction = index / (count - 1);
    const a = Math.sin((1 - fraction) * delta) / Math.sin(delta);
    const b = Math.sin(fraction * delta) / Math.sin(delta);
    const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
    const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
    const z = a * Math.sin(lat1) + b * Math.sin(lat2);

    return [toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)))] as [
      number,
      number,
    ];
  });
}

export function metersToFeet(value: number | null | undefined): number {
  return value ? value * 3.28084 : 0;
}

const REGIONS = (Object.entries(REGION_OUTLINES) as [RegionCode, [number, number][]][]).map(([code, outline]) => ({
  code,
  outline,
  west: Math.min(...outline.map(([lon]) => lon)),
  east: Math.max(...outline.map(([lon]) => lon)),
  south: Math.min(...outline.map(([, lat]) => lat)),
  north: Math.max(...outline.map(([, lat]) => lat)),
}));

function contains(outline: [number, number][], longitude: number, latitude: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[j];
    if (y1 > latitude !== y2 > latitude && longitude < ((x2 - x1) * (latitude - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** The one region a position belongs to, or null over open ocean and near the poles. */
export function getRegionForCoordinates(longitude: number, latitude: number): RegionCode | null {
  for (const region of REGIONS) {
    if (longitude < region.west || longitude > region.east || latitude < region.south || latitude > region.north) continue;
    if (contains(region.outline, longitude, latitude)) return region.code;
  }
  return null;
}

/** Nothing in civil traffic flies above 60,000 ft: a higher report is a faulty transponder. */
export function isPlausibleAltitude(metres: number): boolean {
  return metres <= 18_300;
}

/** Whether an altitude is in range; ends of the range at 0 or the top of the scale are open. */
export function isWithinAltitudeRange(altitudeFeet: number, [low, high]: [number, number]): boolean {
  return (low <= 0 || altitudeFeet >= low) && (high >= ALTITUDE_MAX_FT || altitudeFeet <= high);
}
