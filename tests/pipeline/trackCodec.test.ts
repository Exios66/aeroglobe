// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeHour, encodeHour, quantise, type HourEntry, type SamplePoint } from '../../shared/trackCodec';
import { mulberry32 } from '../../pipeline/random';

const T0 = Date.parse('2026-12-22T18:00:00Z') / 1000;
const pt = (o: Partial<SamplePoint>): SamplePoint => ({
  t: T0,
  lat: 51.4706,
  lon: -0.4619,
  altFt: 3000,
  gsKt: 250,
  trk: 90,
  ...o,
});
const entry = (points: SamplePoint[], over: Partial<HourEntry> = {}): HourEntry => ({ id: 'abc123', cs: 'KLM602', f: '2026-12-22/abc123/3', points, ...over });
const through = (entries: HourEntry[]) => decodeHour(JSON.parse(JSON.stringify(encodeHour(T0, entries))));

describe('hour chunk', () => {
  it('stores the first point in full and the rest as the difference from where the speeds and headings lead', () => {
    // 240 kt due north for 60 s is 7,408 m, or 666 units of 1e-4 degrees.
    const { p } = encodeHour(T0, [entry([
      pt({ t: T0 - 10, lat: 10, lon: -2, altFt: null, gsKt: 240, trk: 359 }),
      pt({ t: T0 + 50, lat: 10.0668, lon: -2.0003, altFt: 1000, gsKt: 240, trk: 1 }),
    ])]);
    expect(p).toEqual([[-10, 60], [100_000, 2], [-20_000, -3], [-1, 41], [240, 0], [359, 2]]);
  });

  it('returns ground runs, legs and empty entries as they were', () => {
    const entries = [
      entry([], { cs: null }), entry([pt({ altFt: null })], { f: null }), entry([pt({}), pt({ t: T0 + 3700 })], { id: 'fedcba', f: '2026-12-22/fedcba/12' }),
    ];
    expect(through(entries)).toEqual(entries);
    expect(through([])).toEqual([]);
  });

  it('restores long, wild tracks exactly, over the poles and the antimeridian', () => {
    const random = mulberry32(7);
    const points = Array.from({ length: 2000 }, (_, i) => pt({
      t: T0 + i * 40 + random(), lat: (random() - 0.5) * 180, lon: (random() - 0.5) * 360,
      altFt: random() < 0.1 ? null : random() * 45_000, gsKt: random() * 600, trk: random() * 360,
    }));
    expect(through([entry(points), entry(points.slice(5), { id: 'fedcba', f: null })]).map((e) => e.points))
      .toEqual([points.map(quantise), points.slice(5).map(quantise)]);
  });

  it('refuses the leg of another day or aircraft', () => {
    for (const f of ['2026-12-21/abc123/1', '2026-12-22/fedcba/1', '2026-12-22/abc123/x']) expect(() => encodeHour(T0, [entry([], { f })])).toThrow(/unexpected flight id/);
  });
});

describe('quantise', () => {
  it('distinguishes ground from zero altitude', () => {
    expect(quantise(pt({ altFt: 0 })).altFt).toBe(0);
    expect(quantise(pt({ altFt: 12.49 })).altFt).toBe(0);
    expect(quantise(pt({ altFt: 12.5 })).altFt).toBe(25);
    expect(quantise(pt({ lat: -0.00001, lon: -0.00001, gsKt: 0 })).lat).toBe(0);
  });

  it('never lets a slightly negative altitude collide with the ground sentinel', () => {
    expect(quantise(pt({ altFt: -25 })).altFt).toBe(0);
    expect(through([entry([pt({ altFt: -25 })])])[0].points[0].altFt).toBe(0);
    expect(quantise(pt({ altFt: null })).altFt).toBeNull();
  });

  it('rounds lat/lon, altitude, and wraps trk', () => {
    const q = quantise(pt({ lat: 12.34567, lon: -45.67894, altFt: 1013, trk: 359.6 }));
    expect(q.lat).toBe(12.3457);
    expect(q.lon).toBe(-45.6789);
    expect(q.altFt).toBe(1025);
    expect(q.trk).toBe(0);
  });
});
