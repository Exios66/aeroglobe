// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeTrace } from '../../pipeline/normalize';
import { generateFixtures } from '../../pipeline/fixtures/generate';
import { markHours, onTheHour, resamplePoints, sedError, simplifyTrack } from '../../pipeline/simplify';
import { KEEP_EVERY_S } from '../../shared/gaps';
import { DEFAULT_SIMPLIFY, type TrackPoint } from '../../pipeline/types';

const pt = (t: number, lat: number, lon: number, altFt: number | null = 10000, ground = false): TrackPoint => ({
  t,
  lat,
  lon,
  altFt: ground ? null : altFt,
  ground,
  gsKt: 400,
  trk: 90,
  cs: null,
});

describe('simplifyTrack', () => {
  it.each([100, 101])('uses the vertical tolerance boundary for a %s ft deviation', (deviation) => {
    const points = [pt(0, 0, 0), pt(30, 0, 0, 10000 + deviation), pt(60, 0, 0)];
    expect(simplifyTrack(points, DEFAULT_SIMPLIFY)).toEqual(
      deviation === 100 ? [points[0], points[2]] : points,
    );
  });

  it('keeps both sides of landing as well as takeoff', () => {
    const points = [
      pt(0, 0, 0), pt(30, 0, 0), pt(60, 0, 0, null, true),
      pt(90, 0, 0, null, true), pt(120, 0, 0), pt(150, 0, 0),
    ];
    expect(simplifyTrack(points, DEFAULT_SIMPLIFY)).toEqual(points);
  });
  it('reduces a constant-speed straight line to a point every eight minutes', () => {
    const pts = Array.from({ length: 500 }, (_, i) => pt(i * 30, 40, -100 + i * 0.01));
    const out = simplifyTrack(pts, DEFAULT_SIMPLIFY);
    expect(out[0]).toBe(pts[0]);
    expect(out.at(-1)).toBe(pts[499]);
    expect(out).toHaveLength(Math.ceil((499 * 30) / KEEP_EVERY_S) + 1);
  });

  it('leaves a longer space only where there were no reports, or on the ground', () => {
    const heard = (ground: boolean) => Array.from({ length: 200 }, (_, i) => pt(i * 30, 40, ground ? -100 : -100 + i * 0.01, 10000, ground))
      .filter(({ t }) => t < 1500 || t > 2900);
    const spaces = (points: TrackPoint[]) => points.slice(1).map((p, i) => p.t - points[i].t).filter((s) => s > KEEP_EVERY_S);
    for (const factor of [1, 16]) {
      const { minSpacingS, horizM, vertFt } = DEFAULT_SIMPLIFY;
      expect(spaces(simplifyTrack(heard(false), { minSpacingS: minSpacingS * factor, horizM: horizM * factor, vertFt: vertFt * factor })))
        .toEqual([expect.closeTo(1440, -3)]);
    }
    expect(simplifyTrack(heard(true), DEFAULT_SIMPLIFY)).toHaveLength(2);
  });

  it('keeps the last report before a silence and the first after it, and makes no silence of its own', () => {
    const coarse = { minSpacingS: 160, horizM: 1200, vertFt: 800 };
    const times = (seconds: number[]) => simplifyTrack(seconds.map((t) => pt(t, 40, -100 + t / 3000)), coarse).map((p) => p.t);
    expect(times([0, 160, 200, 2000, 2040, 2200])).toEqual([0, 200, 2000, 2200]);
    expect(times([0, 159, 639, 1119])).toEqual([0, 159, 639, 1119]);
  });

  it('keeps the corner of a 90 degree turn', () => {
    const pts: TrackPoint[] = [];
    for (let i = 0; i <= 50; i++) pts.push(pt(i * 30, 40, -100 + i * 0.01));
    for (let i = 1; i <= 50; i++) pts.push(pt((50 + i) * 30, 40 + i * 0.01, -99.5));
    const out = simplifyTrack(pts, DEFAULT_SIMPLIFY);
    expect(out.map((p) => p.t)).toContain(50 * 30);
    expect(out.length).toBeLessThanOrEqual(9);
  });

  it('keeps both points around a ground to airborne transition', () => {
    const pts: TrackPoint[] = [];
    for (let i = 0; i < 20; i++) pts.push(pt(i * 30, 40, -100, null, true));
    for (let i = 20; i < 40; i++) pts.push(pt(i * 30, 40, -100 + (i - 20) * 0.01, 10000, false));
    const out = simplifyTrack(pts, DEFAULT_SIMPLIFY);
    const ts = out.map((p) => p.t);
    expect(ts).toContain(19 * 30);
    expect(ts).toContain(20 * 30);
  });

  it('stays within tolerance of what it drops after keeping a point for its time', () => {
    const pts = [[0, 10_000], [480, 10_090], [500, 9_910], [960, 10_000]].map(([t, altFt]) => pt(t, 0, t / 10_000, altFt));
    expect(simplifyTrack(pts, DEFAULT_SIMPLIFY)).toEqual(pts);
  });

  it('returns short inputs unchanged', () => {
    expect(simplifyTrack([], DEFAULT_SIMPLIFY)).toEqual([]);
    const one = [pt(0, 1, 1)];
    expect(simplifyTrack(one, DEFAULT_SIMPLIFY)).toEqual(one);
  });
});

describe('markHours', () => {
  it('adds a point at every hour passed, the short way across the antimeridian and through north', () => {
    const track = [{ ...pt(3000, 10, 179.9, 10000), trk: 350, gsKt: 400 }, { ...pt(4200, 12, -179.7, 12000), trk: 20, gsKt: 440 }];
    const [first, marked, last] = markHours(track);
    expect([first, last]).toEqual(track);
    expect(marked).toMatchObject({ t: 3600, lat: 11, altFt: 11000, ground: false, trk: 5, gsKt: 420 });
    expect(marked.lon).toBeCloseTo(-179.9);
    expect(markHours([pt(3500, 0, 0, null, true), pt(11000, 0, 0, null, true)]).map((p) => p.t)).toEqual([3500, 3600, 7200, 10800, 11000]);
  });

  it('leaves a point that is already there, and takes the state before a takeoff or landing', () => {
    expect(markHours([pt(3590, 0, 0), pt(3600, 0, 0), pt(3610, 0, 0)])).toHaveLength(3);
    expect(markHours([pt(3598, 0, 0, null, true), pt(3602, 0, 0, 300)])[1]).toMatchObject({ ground: true, altFt: null });
    expect(markHours([pt(3598, 0, 0, 300), pt(3602, 0, 0, null, true)])[1]).toMatchObject({ ground: false, altFt: 300 });
  });

  it('has an aircraft stand still between two taxi runs hours apart, but not within one', () => {
    const taxi = (t: number, gsKt: number) => ({ ...pt(t, 50, 10, null, true), gsKt });
    expect(markHours([taxi(3500, 18), taxi(18_100, 9)]).map((p) => p.gsKt)).toEqual([18, 0, 0, 0, 0, 0, 9]);
    expect(markHours([taxi(3590, 18), taxi(3610, 10)])[1].gsKt).toBe(14);
  });

  it('survives simplification', () => {
    const straight = Array.from({ length: 500 }, (_, i) => pt(i * 30 + 7, 40, -100 + i * 0.01));
    expect(simplifyTrack(markHours(straight), DEFAULT_SIMPLIFY, onTheHour).map((p) => p.t))
      .toEqual(expect.arrayContaining([7, 3600, 7200, 10800, 14400, 14977]));
  });
});

describe('resamplePoints', () => {
  it('keeps the spacing boundary, both endpoints, and rapid ground-state changes', () => {
    const points = [
      pt(0, 0, 0), pt(19, 0, 0), pt(20, 0, 0),
      pt(21, 0, 0, null, true), pt(22, 0, 0), pt(23, 0, 0),
    ];
    expect(resamplePoints(points, DEFAULT_SIMPLIFY)).toEqual([
      points[0], points[2], points[3], points[4], points[5],
    ]);
  });

  it('returns a fresh array without mutating the input', () => {
    const points = [pt(0, 0, 0), pt(1, 0, 0)];
    const out = resamplePoints(points, DEFAULT_SIMPLIFY);
    expect(out).toEqual(points);
    expect(out).not.toBe(points);
  });
});

describe('sedError', () => {
  it('interpolates by time, wrapping longitude', () => {
    const a = pt(0, 0, 179.9, 0);
    const b = pt(100, 0, -179.9, 10000);
    const mid = pt(50, 0, 180, 5000);
    const e = sedError(mid, a, b);
    expect(e.horizM).toBeLessThan(1);
    expect(e.vertFt).toBeCloseTo(0, 6);
  });

  it('counts ground as zero vertical error', () => {
    const a = pt(0, 0, 0, 0);
    const b = pt(100, 0, 0.1, 10000);
    expect(sedError(pt(50, 0, 0.05, null, true), a, b).vertFt).toBe(0);
    expect(sedError(pt(50, 0, 0.05, 9000), pt(0, 0, 0, null, true), b).vertFt).toBe(0);
  });
});

describe('fixtures', () => {
  const fx = generateFixtures();
  const tracks = Object.entries(fx)
    .map(([name, trace]) => [name, normalizeTrace(trace)] as const)
    .filter((e): e is readonly [string, NonNullable<ReturnType<typeof normalizeTrace>>] => e[1] !== null);

  it('covers fixtures', () => {
    expect(tracks.length).toBeGreaterThanOrEqual(5);
  });

  it.each(tracks)('%s: every resampled point is within tolerance of its simplified segment', (_n, track) => {
    const out = simplifyTrack(track.points, DEFAULT_SIMPLIFY);
    const kept = new Set(out);
    for (const p of resamplePoints(track.points, DEFAULT_SIMPLIFY)) {
      if (kept.has(p)) continue;
      let i = 1;
      while (out[i]!.t < p.t) i++;
      const e = sedError(p, out[i - 1]!, out[i]!);
      expect(e.horizM).toBeLessThanOrEqual(DEFAULT_SIMPLIFY.horizM + 1);
      expect(e.vertFt).toBeLessThanOrEqual(DEFAULT_SIMPLIFY.vertFt + 1);
    }
  });

  it('antimeridian simplifies to < 20% and keeps the crossing intact', () => {
    const track = tracks.find(([n]) => n.startsWith('antimeridian'))![1];
    const out = simplifyTrack(track.points, DEFAULT_SIMPLIFY);
    expect(out.length).toBeLessThan(track.points.length * 0.2);
    expect(out[0]).toBe(track.points[0]);
    expect(out[out.length - 1]).toBe(track.points[track.points.length - 1]);
    // no point dropped across the crossing: kept points exist on both sides
    expect(out.some((p) => p.lon > 0)).toBe(true);
    expect(out.some((p) => p.lon < 0)).toBe(true);
    // no gap in the output spans more than a wrapped-lon sanity bound
    for (let i = 1; i < out.length; i++) {
      const d = Math.abs(((out[i]!.lon - out[i - 1]!.lon + 540) % 360) - 180);
      expect(d).toBeLessThan(60);
    }
  });
});
