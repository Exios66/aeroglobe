// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildDay } from '../../pipeline/build';
import { mulberry32 } from '../../pipeline/random';
import { simulateLeg, type Airport } from '../../pipeline/simulation/flight';
import { FLEET, HUBS } from '../../pipeline/simulation/world';
import { SIMULATED_DATE, simulatedSource, simulateDay, type SimulatedLeg } from '../../pipeline/sources/simulated';
import type { Catalog, FlightRecord } from '../../pipeline/types';
import { decodeFlights } from '../../shared/flightIndex';
import { decodeHour } from '../../shared/trackCodec';
import { clearStaticDataCache, fetchChunkStates } from '../../src/services/staticData';
import { Fleet, HIDDEN, PROJECTED, RECORDED } from '../../src/sim/fleet';
import { distanceM, headingDelta } from '../../src/sim/geodesy';
import { PROJECTION_HORIZON_S, timeWindow } from '../../src/sim/timeWindow';

const KNOT = 0.514444;
const day: SimulatedLeg[][] = [];
let dir: string;
let catalog: Catalog;
let flights: FlightRecord[];

beforeAll(async () => {
  for await (const legs of simulateDay(SIMULATED_DATE)) day.push(legs);
  dir = await mkdtemp(join(tmpdir(), 'aeroglobe-simulated-'));
  catalog = await buildDay({
    date: SIMULATED_DATE, source: simulatedSource, outDir: dir, now: new Date('2026-10-13T00:00:00Z'),
    window: 1, maxBytesGz: 2_000_000, featured: true, selfContainedHours: true, refInputsDir: 'pipeline/inputs',
  });
  flights = decodeFlights(JSON.parse(await readFile(join(dir, `flights/${SIMULATED_DATE}.json`), 'utf8')));
}, 180_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the simulated schedule', () => {
  const legs = () => day.flat();

  it('is the same every time for one date and different for another', async () => {
    const first = async (date: string) => {
      for await (const trace of simulatedSource.traces(date)) return trace;
      return null;
    };
    const once = await first(SIMULATED_DATE);
    expect(await first(SIMULATED_DATE)).toEqual(once);
    expect(await first('2026-10-13')).not.toEqual(once);
  });

  it('has about 2,400 flights, most of them by airframes that fly several legs', () => {
    expect(legs().length).toBeGreaterThan(2200);
    expect(legs().length).toBeLessThan(2600);
    expect(day.filter((own) => own.length > 1).length / day.length).toBeGreaterThan(0.75);
  });

  it('sends each airframe on from where it landed, after time on the ground', () => {
    for (const own of day) {
      for (let i = 1; i < own.length; i++) {
        expect(own[i].from.icao).toBe(own[i - 1].to.icao);
        const landed = own[i - 1].start + own[i - 1].points[own[i - 1].points.length - 1].t;
        expect(own[i].start - landed).toBeGreaterThanOrEqual(25 * 60);
      }
    }
  });

  it('cannot be mistaken for real traffic', () => {
    expect(new Set(legs().map((leg) => leg.callsign)).size).toBe(legs().length);
    for (const leg of legs()) {
      expect(leg.callsign).toMatch(/^SIM\d+$/);
      expect(leg.icao24).toMatch(/^fa[0-9a-f]{4}$/);
    }
    expect(simulatedSource.attribution).toBe('Simulated by AeroGlobe; not real flights');
    for (const flight of flights) {
      expect(flight.al).toBeNull();
      expect(flight.r).toMatch(/^SIM-\d{3}$/);
    }
  });

  it('flies types only as far as they can go', () => {
    for (const leg of legs()) {
      const km = distanceM([leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]) / 1000;
      expect(km).toBeGreaterThanOrEqual(leg.type.minKm);
      expect(km).toBeLessThanOrEqual(leg.type.maxKm);
    }
  });

  it('follows the Sun: short flights leave by day, wherever they are', () => {
    const short = new Set(FLEET.slice(0, 2).flatMap((group) => group.types.map((type) => type.code)));
    const local = legs().filter((leg) => short.has(leg.type.code)).map((leg) => (leg.start / 3600 + leg.from.lon / 15 + 48) % 24);
    expect(local.filter((hour) => hour < 5.6 || hour > 22.7)).toEqual([]);
    // Eight hours of local day against the small hours, in UTC: China is eight ahead, the US five to eight behind.
    const departures = (country: string, from: number, to: number) => legs().filter((leg) => {
      const hour = (leg.start / 3600) % 24;
      return leg.from.country === country && hour >= from && hour < to;
    }).length;
    expect(departures('CN', 0, 8)).toBeGreaterThan(departures('CN', 14, 21) * 2);
    expect(departures('US', 14, 22)).toBeGreaterThan(departures('US', 5, 11) * 2);
  });
});

describe('simulated flight', () => {
  it('moves at the speed it reports, without jumps', () => {
    for (const { points } of day.flat()) {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const dt = b.t - a.t;
        if (dt <= 0) expect.fail(`time runs backwards at ${b.t}`);
        const covered = distanceM([a.lon, a.lat], [b.lon, b.lat]) / dt / KNOT;
        if (a.altFt !== null && b.altFt !== null && Math.abs(covered - (a.gsKt + b.gsKt) / 2) > 12) {
          expect.fail(`covered ground at ${covered} kt while reporting ${a.gsKt} to ${b.gsKt}`);
        }
        if (covered > 560) expect.fail(`moved at ${covered} kt`);
      }
    }
  }, 60_000);

  it('climbs, descends, turns and cruises within what airliners do', () => {
    for (const { points, type, callsign } of day.flat()) {
      const air = points.filter((point) => point.altFt !== null);
      let back = 0;
      let turned = 0;
      for (let i = 1; i < air.length; i++) {
        const perMinute = (air[i].altFt! - air[i - 1].altFt!) / (air[i].t - air[i - 1].t) * 60;
        if (perMinute > 2600 || perMinute < -2700) expect.fail(`${callsign} changes altitude at ${perMinute} ft/min`);
        turned += headingDelta(air[i - 1].trk, air[i].trk);
        while (air[i].t - air[back].t > 20) turned -= headingDelta(air[back].trk, air[++back].trk);
        const dt = air[i].t - air[back].t;
        const rate = Math.abs(turned) / Math.max(dt, 15) * Math.PI / 180;
        const bank = Math.atan(air[i].gsKt * KNOT * rate / 9.81) * 180 / Math.PI;
        if (bank > 30) expect.fail(`${callsign} banks ${bank} degrees`);
      }
      const top = Math.max(...air.map((point) => point.altFt!));
      expect(top).toBeLessThanOrEqual(type.ceilingFt);
      expect(top).toBeGreaterThanOrEqual(16_000);
      expect(Math.min(...air.map((point) => point.gsKt))).toBeGreaterThan(100);
    }
  }, 60_000);

  const place = (icao: string, lon: number, lat: number): Airport => ({ icao, country: 'XX', lon, lat, elevFt: 100 });
  const WEST = place('AAAA', -60, 45);
  const EAST = place('BBBB', 10, 48);
  const widebody = FLEET[2].types[1];
  const levels = (from: Airport, to: Airport) => {
    const air = simulateLeg(from, to, widebody, mulberry32(5)).filter((point) => point.altFt !== null);
    const time = new Map<number, number>();
    for (let i = 1; i < air.length; i++) {
      if (air[i].altFt === air[i - 1].altFt) time.set(air[i].altFt!, (time.get(air[i].altFt!) ?? 0) + air[i].t - air[i - 1].t);
    }
    return [...time].filter(([, seconds]) => seconds > 900).map(([ft]) => ft);
  };

  it('uses odd levels eastbound and even levels westbound, and steps up on a long leg', () => {
    const east = levels(WEST, EAST);
    const west = levels(EAST, WEST);
    expect(east.map((ft) => (ft / 1000) % 2)).toEqual([1, 1]);
    expect(west.map((ft) => (ft / 1000) % 2)).toEqual([0, 0]);
    expect(east[1] - east[0]).toBe(2000);
  });

  it('takes two flights on one route along slightly different tracks', () => {
    const middle = (seed: number) => {
      const points = simulateLeg(WEST, EAST, widebody, mulberry32(seed));
      return points.reduce((best, point) => (Math.abs(point.lon + 25) < Math.abs(best.lon + 25) ? point : best));
    };
    const [a, b] = [middle(1), middle(2)];
    const apart = distanceM([a.lon, a.lat], [b.lon, b.lat]);
    expect(apart).toBeGreaterThan(1000);
    expect(apart).toBeLessThan(400_000);
  });
});

describe('the simulated day in the pipeline', () => {
  it('finds the intended airports for more than 95% of flights', () => {
    const intended = new Map(day.flat().map((leg) => [leg.callsign, `${leg.from.icao}-${leg.to.icao}`]));
    const right = flights.filter((flight) => flight.cs && intended.get(flight.cs) === `${flight.dep.ap}-${flight.arr.ap}`);
    expect(flights.length).toBe(intended.size);
    expect(right.length / flights.length).toBeGreaterThan(0.95);
    expect(new Set(flights.flatMap((flight) => [flight.dep.ap, flight.arr.ap])).size).toBeGreaterThan(Object.keys(HUBS).length * 0.9);
  });

  it('has traffic in every hour and stays small', async () => {
    const [built] = catalog.days;
    let bytes = 0;
    for (const hour of built.hours) {
      expect(hour.aircraft).toBeGreaterThan(300);
      expect(hour.bytes).toBeLessThan(200_000);
      const raw = await readFile(join(dir, hour.file), 'utf8');
      bytes += raw.length;
      expect(decodeHour(JSON.parse(raw)).some(({ points }) => points.length > 5)).toBe(true);
    }
    expect(bytes).toBeLessThan(6_000_000);
  });

  it('hands over from hour to hour with every aircraft in place and none projected', async () => {
    vi.stubGlobal('fetch', async (file: string) => ({ ok: true, json: async () => JSON.parse(await readFile(file, 'utf8')) }));
    const options = { project: true, horizonS: PROJECTION_HORIZON_S, tailS: 0 };
    const dayStart = Date.parse(`${SIMULATED_DATE}T00:00:00Z`) / 1000;
    let before: Fleet | null = null;
    for (const { h, file } of catalog.days[0].hours) {
      const fleet: Fleet = new Fleet(await fetchChunkStates(`${dir}/`, file));
      const start = dayStart + h * 3600;
      const range = { start: start * 1000, recordedEnd: (start + 3600) * 1000, end: (start + 3600) * 1000, endsAtHour: true };
      if (h < 23) expect(timeWindow(fleet, true, h + 1)).toEqual(range);
      for (let t = start; t <= start + 3600; t += 60) expect(fleet.evaluate(t, options).source).not.toContain(PROJECTED);

      const at = fleet.evaluate(start, options);
      const from = before?.evaluate(start, options);
      if (before && from) {
        for (const [j, { icao24 }] of before.flights.entries()) {
          const i = fleet.slotOf(icao24);
          // An aircraft that has parked for the day is not in the next file.
          if (from.source[j] === HIDDEN || (i < 0 && from.onGround[j])) continue;
          expect(at.source[i]).toBe(RECORDED);
          const apart = Math.hypot(...[0, 1, 2].map((axis) => at.position[i * 3 + axis] - from.position[j * 3 + axis]));
          expect(apart).toBeLessThan(1);
          expect(Math.abs(headingDelta(at.headingDeg[i], from.headingDeg[j]))).toBeLessThan(0.1);
        }
      }
      before = fleet;
    }
    clearStaticDataCache();
    vi.unstubAllGlobals();
  }, 60_000);
});
