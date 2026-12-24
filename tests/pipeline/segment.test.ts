// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { AirportIndex } from '../../pipeline/airportIndex';
import { FIXTURE_DATE, generateFixtures } from '../../pipeline/fixtures/generate';
import { normalizeTrace } from '../../pipeline/normalize';
import { buildAirlines, buildAirports } from '../../pipeline/ref';
import { segmentFlights, type SegmentedTrack } from '../../pipeline/segment';
import type { RawTrack, TrackPoint } from '../../pipeline/types';

const fx = generateFixtures();
const read = (f: string) => readFileSync(new URL(`../../pipeline/inputs/${f}`, import.meta.url), 'utf8');

let airports: AirportIndex;
let airlines: Set<string>;

beforeAll(() => {
  airports = new AirportIndex(buildAirports(read('ourairports-filtered.csv'), read('openflights-airports.dat')));
  airlines = new Set(buildAirlines(read('openflights-airlines.dat')).map((a) => a[0]));
});

function seg(name: string): SegmentedTrack {
  const track = normalizeTrace(fx[`${name}.json`]);
  if (!track) throw new Error(`fixture ${name} normalised to null`);
  return segmentFlights(track, FIXTURE_DATE, airports, airlines);
}

describe('segmentFlights', () => {
  const dayStart = Date.parse(`${FIXTURE_DATE}T00:00:00Z`) / 1000;
  const point = (t: number, altFt: number | null, extra: Partial<TrackPoint> = {}): TrackPoint => ({
    t: dayStart + t, lat: 0, lon: 0, altFt, ground: altFt === null,
    gsKt: 100, trk: 90, cs: null, ...extra,
  });
  const track = (points: TrackPoint[]): RawTrack => ({
    id: 'abc123', reg: 'N123', type: 'A320', category: 'A3', points,
  });
  const noAirports = new AirportIndex([]);

  it.each([
    // One hour at 100 kt is 1.667 degrees along the equator.
    [1800, 0, 1], [1801, 0, 2], [3600, 0, 2], [3600, 0.9, 2], [3600, 1.1, 1], [3600, 1.667, 1], [36_000, 16.67, 1],
  ])('a silence of %s s over %s degrees yields %s flights', (dt, lon, count) => {
    const input = track([point(0, 10000), point(dt, 3000, { lon })]);
    const result = segmentFlights(input, FIXTURE_DATE, noAirports, new Set());
    expect(result.flights).toHaveLength(count);
    expect(Array.from(result.flightOf)).toEqual(count === 1 ? [0, 0] : [0, 1]);
  });

  it.each([2999, 3000])('infers an airport only below 3000 ft AGL: %s', (agl) => {
    const index = new AirportIndex([['HIGH', null, 'High', '', '', 0, 0, 5000, null]]);
    const result = segmentFlights(track([point(0, 5000 + agl)]), FIXTURE_DATE, index, new Set());
    const expected = { ap: agl < 3000 ? 'HIGH' : null, t: dayStart, conf: agl < 3000 ? 'inferred' : 'unknown' };
    expect(result.flights[0].dep).toEqual(expected);
    expect(result.flights[0].arr).toEqual(expected);
  });

  it('uses ground endpoints for airport lookup and airborne endpoints for times', () => {
    const index = new AirportIndex([['HOME', null, 'Home', '', '', 0, 0, 0, null]]);
    const input = track([point(0, null), point(10, 10000), point(20, 10000), point(30, null)]);
    const result = segmentFlights(input, FIXTURE_DATE, index, new Set());
    expect(result.flights[0].dep).toEqual({ ap: 'HOME', t: dayStart + 10, conf: 'ground' });
    expect(result.flights[0].arr).toEqual({ ap: 'HOME', t: dayStart + 20, conf: 'ground' });
    expect(Array.from(result.flightOf)).toEqual([-1, 0, 0, -1]);
  });

  it.each([
    ['UAL123', 'UAL'], ['ZZZ123', null], ['UALABC', null], ['ual123', null], [null, null],
  ])('recognises a known airline only with a three-letter numeric callsign: %s', (cs, al) => {
    const input = track([point(0, 10000), point(30, 10000, { cs })]);
    const result = segmentFlights(input, FIXTURE_DATE, noAirports, new Set(['UAL']));
    expect(result.flights[0]).toMatchObject({ cs, al, r: 'N123', ty: 'A320' });
  });

  it('handles an empty track', () => {
    const result = segmentFlights(track([]), FIXTURE_DATE, noAirports, new Set());
    expect(result.flights).toEqual([]);
    expect(Array.from(result.flightOf)).toEqual([]);
  });

  it('sums airborne distance and records distinct hours in chronological order', () => {
    const input = track([
      point(3500, null, { lon: -1 }), point(3590, 1000),
      point(3600, 2000, { lon: 1 }), point(3630, 1500, { lon: 0 }),
      point(3700, null, { lon: -1 }),
    ]);
    const result = segmentFlights(input, FIXTURE_DATE, noAirports, new Set());
    expect(result.flights[0]).toMatchObject({ km: 222, maxAltFt: 2000, hours: [0, 1] });
  });

  it('lists the hours a flight crossed out of range, since their files hold it too', () => {
    const input = track([point(3000, 35_000, { lon: 0, gsKt: 460 }), point(13_000, 35_000, { lon: 21, gsKt: 460 })]);
    expect(segmentFlights(input, FIXTURE_DATE, noAirports, new Set()).flights.map((f) => f.hours)).toEqual([[0, 1, 2, 3]]);
  });

  it('normal: one flight KORD to KDEN', () => {
    const { flights } = seg('normal');
    expect(flights).toHaveLength(1);
    const f = flights[0];
    expect(f.id).toBe('2026-10-12/f00001/1');
    expect(f.dep).toMatchObject({ ap: 'KORD', conf: 'ground' });
    expect(f.arr).toMatchObject({ ap: 'KDEN', conf: 'ground' });
    expect(Math.abs(f.km - 1430) / 1430).toBeLessThan(0.03);
    expect(f.maxAltFt).toBe(37000);
    expect(f.al).toBe('UAL');
    expect(f.hours).toEqual([3, 4, 5]);
  });

  it('multileg: two flights with ids /1 and /2', () => {
    const { flights } = seg('multileg');
    expect(flights.map((f) => f.id)).toEqual(['2026-10-12/f00002/1', '2026-10-12/f00002/2']);
    expect([flights[0].dep.ap, flights[0].arr.ap]).toEqual(['KORD', 'KDEN']);
    expect([flights[1].dep.ap, flights[1].arr.ap]).toEqual(['KDEN', 'KLAX']);
  });

  it('gap: one flight, since it came out of the silence where it would have flown', () => {
    expect(seg('gap').flights).toHaveLength(1);
  });

  it('starts a second flight, from an unknown airport, where an aircraft must have been down', () => {
    const { flights } = segmentFlights(track([point(0, 9000), point(7200, 9000)]), FIXTURE_DATE, noAirports, new Set());
    expect(flights.map(({ dep, arr }) => [dep.conf, arr.conf])).toEqual([['unknown', 'unknown'], ['unknown', 'unknown']]);
  });

  it('judges a silence by the rounded speeds that the app reads', () => {
    // 58.4 kt is just above the slowest flying speed and the 58 kt in the hour file just below it.
    const slow = (t: number, lon: number) => ({ ...point(t, 9000), lat: 0, lon, gsKt: 58.4 });
    const { flights } = segmentFlights(track([slow(3000, 0), slow(12_000, 2.4)]), FIXTURE_DATE, noAirports, new Set());
    expect(flights).toHaveLength(2);
  });

  it('groundonly: no flights, all points -1', () => {
    const { flights, flightOf } = seg('groundonly');
    expect(flights).toHaveLength(0);
    expect(Array.from(flightOf).every((v) => v === -1)).toBe(true);
  });

  it('flight still airborne at end of day has unknown arrival', () => {
    const { flights } = seg('midnight');
    expect(flights).toHaveLength(1);
    expect(flights[0].arr.conf).toBe('unknown');
    expect(flights[0].arr.ap).toBeNull();
  });

  it('turnaround yields two flights', () => {
    const { flights } = seg('turnaround');
    expect(flights.map((f) => f.id)).toEqual(['2026-10-12/f00009/1', '2026-10-12/f00009/2']);
  });

  it('flightOf indexes flights and marks ground as -1', () => {
    const { track, flightOf, flights } = seg('normal');
    expect(flightOf.length).toBe(track.points.length);
    track.points.forEach((p, i) => {
      if (p.ground) expect(flightOf[i]).toBe(-1);
      else expect(flightOf[i]).toBeGreaterThanOrEqual(0);
    });
    expect(Math.max(...flightOf)).toBe(flights.length - 1);
  });

  it('pins the fixture flight total at 10', () => {
    const counts: Record<string, number> = {};
    for (const [name, tr] of Object.entries(fx)) {
      const track = normalizeTrace(tr);
      if (track) counts[name.replace('.json', '')] = segmentFlights(track, FIXTURE_DATE, airports, airlines).flights.length;
    }
    expect(counts).toMatchObject({
      normal: 1, multileg: 2, gap: 1, groundonly: 0, antimeridian: 1,
      glitch: 1, hourboundary: 1, midnight: 1, turnaround: 2,
    });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(10);
  });
});
