export interface SamplePoint {
  t: number;
  lat: number;
  lon: number;
  altFt: number | null; // null = on ground
  gsKt: number;
  trk: number;
}

/** One aircraft on one leg, or on the ground, in one hour. */
export interface HourEntry {
  /** Address, in lowercase hexadecimal. */
  id: string;
  /** The last callsign heard in the hour. */
  cs: string | null;
  /** Id of its record in the flights index, `<date>/<id>/<n>`; null on the ground. */
  f: string | null;
  points: SamplePoint[];
}

/**
 * `tracks/<date>/<HH>.json`. Everything is in columns, because neighbours in a column resemble each other and compress
 * well. The first four have a value per entry, and each column of `p` has one per point, entry after entry.
 */
export interface HourChunk {
  v: 2;
  /** Start of the hour in Unix seconds. Its UTC date is the one in the ids of the legs. */
  t0: number;
  id: string[];
  cs: (string | null)[];
  /** Number of the leg in its aircraft's day; 0 on the ground. */
  leg: number[];
  /** Number of points. */
  n: number[];
  /**
   * Time, latitude, longitude, altitude, speed and heading, as `toInts` rounds them. The first point of an entry is
   * given in full, and later ones as the difference from the point before. For latitude and longitude, that is the
   * difference from where the reported speeds and headings lead, which is far smaller than the distance flown.
   */
  p: number[][];
}

const COLUMNS = 6;
const RAD = Math.PI / 180;
/** Units of 1e-4 degrees of latitude in a knot held for a second. */
const UNITS_PER_KNOT_SECOND = (0.514444 / 111_195) * 1e4;

// Math.round that never returns -0 (keeps deep-equality stable).
const rnd = (x: number): number => Math.round(x) + 0;
const halfTurn = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** Quantizes to [seconds from t0, lat/lon in 1e-4 degrees, altitude in 25 ft, knots, degrees]; ground is -1. */
function toInts(p: SamplePoint, t0: number): number[] {
  return [
    rnd(p.t - t0),
    rnd(p.lat * 1e4),
    rnd(p.lon * 1e4),
    p.altFt === null ? -1 : rnd(Math.max(0, p.altFt) / 25),
    rnd(p.gsKt),
    rnd(p.trk) % 360,
  ];
}

/** Restores a quantized group to a sample, using t0 in Unix seconds and -1 for ground altitude. */
function fromInts(g: readonly number[], t0: number): SamplePoint {
  return {
    t: t0 + g[0],
    lat: g[1] / 1e4,
    lon: g[2] / 1e4,
    altFt: g[3] === -1 ? null : g[3] * 25,
    gsKt: g[4],
    trk: g[5],
  };
}

/**
 * The lossy values a decode of the encoded point returns.
 * Rounds time to seconds, coordinates to 1e-4 degrees, altitude to 25 ft, and speed
 * to knots; rounds heading to degrees modulo 360. Preserves null ground altitude.
 */
export function quantise(p: SamplePoint): SamplePoint {
  return fromInts(toInts(p, 0), 0);
}

/** How far the mean of two velocities leads in the time between them, in units of 1e-4 degrees. */
function drift(before: readonly number[], seconds: number, speed: number, heading: number): [lat: number, lon: number] {
  const [, lat, , , speedBefore, headingBefore] = before;
  const reach = (seconds * UNITS_PER_KNOT_SECOND) / 2;
  const north = speedBefore * Math.cos(headingBefore * RAD) + speed * Math.cos(heading * RAD);
  const east = speedBefore * Math.sin(headingBefore * RAD) + speed * Math.sin(heading * RAD);
  // Only so far towards the poles, where a degree of longitude shrinks to nothing.
  const shrink = Math.max(0.05, Math.cos((lat / 1e4) * RAD));
  return [rnd(north * reach), rnd((east * reach) / shrink)];
}

/** Packs the entries of the hour that starts at t0, in Unix seconds. @throws {Error} On the id of another day's leg. */
export function encodeHour(t0: number, entries: HourEntry[]): HourChunk {
  const date = new Date(t0 * 1000).toISOString().slice(0, 10);
  const p: number[][] = Array.from({ length: COLUMNS }, () => []);
  for (const { points } of entries) {
    let before: number[] | null = null;
    for (const point of points) {
      const now = toInts(point, t0);
      const change = before ? now.map((value, i) => value - before![i]) : now;
      if (before) {
        const [lat, lon] = drift(before, change[0], now[4], now[5]);
        change[1] -= lat;
        change[2] -= lon;
        change[5] = halfTurn(change[5]);
      }
      change.forEach((value, i) => p[i].push(value + 0));
      before = now;
    }
  }
  return {
    v: 2,
    t0,
    id: entries.map((entry) => entry.id),
    cs: entries.map((entry) => entry.cs),
    leg: entries.map(({ id, f }) => {
      if (f === null) return 0;
      const leg = Number(f.slice(f.lastIndexOf('/') + 1));
      if (!(leg > 0) || f !== `${date}/${id}/${leg}`) throw new Error(`unexpected flight id '${f}'`);
      return leg;
    }),
    n: entries.map((entry) => entry.points.length),
    p,
  };
}

/** The entries of an hour, with the values `quantise` gives. */
export function decodeHour({ t0, id, cs, leg, n, p }: HourChunk): HourEntry[] {
  const date = new Date(t0 * 1000).toISOString().slice(0, 10);
  let at = 0;
  return id.map((address, i) => {
    const points: SamplePoint[] = [];
    let before: number[] | null = null;
    for (const end = at + n[i]; at < end; at++) {
      const now: number[] = [];
      for (let column = 0; column < COLUMNS; column++) now.push(p[column][at] + (before ? before[column] : 0));
      if (before) {
        now[5] = (now[5] + 360) % 360;
        const [lat, lon] = drift(before, p[0][at], now[4], now[5]);
        now[1] += lat;
        now[2] += lon;
      }
      points.push(fromInts(now, t0));
      before = now;
    }
    return { id: address, cs: cs[i], f: leg[i] ? `${date}/${address}/${leg[i]}` : null, points };
  });
}
