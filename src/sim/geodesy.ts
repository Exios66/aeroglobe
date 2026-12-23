/**
 * Spherical navigation on unit vectors. Every direction here is a geodetic surface normal, so
 * converting to an Earth-fixed position needs no trigonometry (see `writeEcef`).
 */
export type Vec3 = [number, number, number];

export const EARTH_RADIUS_M = 6_371_008.8;
export const DEG = Math.PI / 180;

const WGS84_A2 = 6_378_137 ** 2;
const WGS84_B2 = 6_356_752.314245179 ** 2;

export function toNormal(lonDeg: number, latDeg: number): Vec3 {
  const lon = lonDeg * DEG;
  const lat = latDeg * DEG;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
}

/** [longitude, latitude] in degrees. */
export function fromNormal(x: number, y: number, z: number): [number, number] {
  return [Math.atan2(y, x) / DEG, Math.atan2(z, Math.hypot(x, y)) / DEG];
}

/** Writes the WGS84 Earth-fixed position of a surface normal at a height, in metres. */
export function writeEcef(
  out: Float64Array | number[],
  offset: number,
  x: number,
  y: number,
  z: number,
  heightM: number,
): void {
  const gamma = Math.sqrt(WGS84_A2 * x * x + WGS84_A2 * y * y + WGS84_B2 * z * z);
  out[offset] = x * (WGS84_A2 / gamma + heightM);
  out[offset + 1] = y * (WGS84_A2 / gamma + heightM);
  out[offset + 2] = z * (WGS84_B2 / gamma + heightM);
}

export function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

/** Signed shortest turn from one heading to another, in (-180, 180]. */
export function headingDelta(fromDeg: number, toDeg: number): number {
  const delta = normalizeDegrees(toDeg - fromDeg);
  return delta > 180 ? delta - 360 : delta;
}

/** Great-circle distance in metres between two [lon, lat] positions. */
export function distanceM(from: [number, number], to: [number, number]): number {
  const a = toNormal(...from);
  const b = toNormal(...to);
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * EARTH_RADIUS_M;
}

/**
 * Moves along the great circle that leaves `n` on a heading. Returns the new normal and the
 * heading on arrival, which changes along any great circle that is not a meridian or the equator.
 */
export function advance(n: Vec3, headingDeg: number, distance: number): { normal: Vec3; heading: number } {
  const [x, y, z] = n;
  const horizontal = Math.hypot(x, y) || 1e-12;
  const heading = headingDeg * DEG;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  // Local east and north, combined into the unit direction of travel.
  const east: Vec3 = [-y / horizontal, x / horizontal, 0];
  const north: Vec3 = [(-z * x) / horizontal, (-z * y) / horizontal, horizontal];
  const dx = east[0] * sinH + north[0] * cosH;
  const dy = east[1] * sinH + north[1] * cosH;
  const dz = north[2] * cosH;
  const angle = distance / EARTH_RADIUS_M;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const normal: Vec3 = [x * c + dx * s, y * c + dy * s, z * c + dz * s];
  return { normal, heading: headingOf(normal, [dx * c - x * s, dy * c - y * s, dz * c - z * s]) };
}

/** Compass heading, in degrees, of a tangent direction at a surface normal. */
export function headingOf(n: Vec3, direction: Vec3): number {
  const [x, y, z] = n;
  const horizontal = Math.hypot(x, y) || 1e-12;
  const east = (-y * direction[0] + x * direction[1]) / horizontal;
  const north = (-z * x * direction[0] - z * y * direction[1]) / horizontal + horizontal * direction[2];
  return normalizeDegrees(Math.atan2(east, north) / DEG);
}
