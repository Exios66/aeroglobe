import type { ReadsbTrace } from '../readsb';
import type { TraceSource } from './types';

type StateRow = unknown[];

/** Shape of the subset of OpenSky `/states/all` rows this adapter reads. */
export interface OpenSkySnapshot {
  /** Unix seconds of the response. */
  time: number;
  states: StateRow[] | null;
}

const OPEN_SKY_URL = 'https://opensky-network.org/api/states/all';

/** Optional Basic auth for the OpenSky API; without it the anonymous quota applies. */
function authHeader(): Record<string, string> {
  const user = process.env.OPENSKY_USER;
  const pass = process.env.OPENSKY_PASS;
  if (!user || !pass) return {};
  return { Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` };
}

const REQUEST_TIMEOUT_MS = 18_000;

/** Fetches a global state-vector snapshot for the current instant. @throws {Error} On a non-OK response or a stalled one. */
export async function fetchOpenSkySnapshot(): Promise<OpenSkySnapshot> {
  const response = await fetch(OPEN_SKY_URL, { headers: authHeader(), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`OpenSky request failed with status ${response.status}`);
  return (await response.json()) as OpenSkySnapshot;
}

export interface SamplingPlan {
  /** Snapshots wanted. */
  count: number;
  /** Seconds from the start of one request to the start of the next. */
  intervalS: number;
  /** Seconds after which no further request is started. */
  budgetS: number;
}

/**
 * Takes several snapshots a fixed interval apart. Only the first must succeed: a later one that
 * fails or would start too late is skipped, because two observations still make a trail.
 */
export async function sampleOpenSky(
  plan: SamplingPlan,
  deps: { fetch: () => Promise<OpenSkySnapshot>; sleep: (ms: number) => Promise<void>; now: () => number } = {
    fetch: fetchOpenSkySnapshot,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  },
): Promise<OpenSkySnapshot[]> {
  const started = deps.now();
  const snapshots: OpenSkySnapshot[] = [];
  for (let i = 0; i < plan.count; i++) {
    const elapsed = deps.now() - started;
    const due = Math.max(elapsed, i * plan.intervalS * 1000);
    if (i > 0 && due > plan.budgetS * 1000) break;
    if (due > elapsed) await deps.sleep(due - elapsed);
    try {
      const snapshot = await deps.fetch();
      snapshots.push(snapshot);
      console.log(`snapshot ${i + 1}/${plan.count}: ${snapshot.states?.length ?? 0} states at ${new Date(snapshot.time * 1000).toISOString()}`);
    } catch (error) {
      if (snapshots.length === 0) throw error;
      console.warn(`snapshot ${i + 1}/${plan.count} skipped:`, error instanceof Error ? error.message : error);
    }
  }
  return snapshots;
}

/**
 * Converts one state-vector row into a single-point readsb trace, or null when the row has
 * no usable aircraft or position. `on_ground` is ignored: OpenSky leaves
 * altitude unset for ground rows, which becomes `'ground'` in the trace format.
 *
 * The point is dated by when the position was received, not by the last message of any kind: an
 * aircraft can keep talking for a while without reporting a new position, and dating the old position
 * by the new message would make it appear to stop.
 */
export function rowToTrace(row: StateRow, fallbackTime: number): ReadsbTrace | null {
  const icao = row[0];
  const callsign = typeof row[1] === 'string' ? row[1].trim() : '';
  const observed = [row[3], row[4]].find((time) => typeof time === 'number' && time > 0) as number | undefined;
  const lon = row[5];
  const lat = row[6];
  const alt = row[7];
  const ground = row[8] === true;
  const gs = row[9];
  const track = row[10];
  if (typeof icao !== 'string' || !/^[0-9a-f]{6}$/i.test(icao)) return null;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  const altitude = ground ? 'ground' : typeof alt === 'number' ? alt * 3.28084 : null;
  if (altitude === null) return null;

  const t = Math.round(observed ?? fallbackTime);
  return {
    icao: icao.toLowerCase(),
    timestamp: t,
    // [dtSec, lat, lon, alt, gs, trk, flags, vrate, details]
    trace: [
      [
        0,
        lat,
        lon,
        altitude,
        typeof gs === 'number' ? gs * 1.94384 : null,
        typeof track === 'number' ? track : null,
        false,
        null,
        callsign ? { flight: callsign } : null,
      ],
    ],
  };
}

/**
 * Builds a TraceSource from already-parsed snapshots by keeping, per aircraft, the newest
 * snapshots up to `maxPoints` at least `minSpacingS` apart. Points are ordered by time so
 * the pipeline's per-second dedupe keeps them.
 */
export function snapshotsToTraceSource(
  snapshots: OpenSkySnapshot[],
  opts: { name: string; attribution: string; minSpacingS?: number; maxPoints?: number },
): TraceSource {
  return {
    name: opts.name,
    attribution: opts.attribution,
    async *traces(): AsyncGenerator<ReadsbTrace> {
      const minSpacing = opts.minSpacingS ?? 300;
      const maxPoints = opts.maxPoints ?? 24;
      const byId = new Map<string, ReadsbTrace[]>();
      for (const snap of snapshots) {
        for (const row of snap.states ?? []) {
          const trace = rowToTrace(row, snap.time);
          if (!trace) continue;
          const list = byId.get(trace.icao) ?? [];
          const last = list[list.length - 1];
          if (last && trace.timestamp - last.timestamp < minSpacing) continue;
          list.push(trace);
          byId.set(trace.icao, list);
        }
      }
      for (const list of byId.values()) {
        const kept = list.slice(-maxPoints);
        if (kept.length === 0) continue;
        const head = kept[0];
        const points = kept.map((t) => {
          const p = [...t.trace[0]];
          p[0] = t.timestamp - head.timestamp;
          return p;
        });
        yield { icao: head.icao, timestamp: head.timestamp, trace: points };
      }
    },
  };
}
