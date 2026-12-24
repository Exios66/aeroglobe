// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { FlightRecord } from '../../shared/dataFormat';
import { decodeFlights, encodeFlights } from '../../shared/flightIndex';

const DATE = '2026-12-22';
const T0 = Date.parse(`${DATE}T00:00:00Z`) / 1000;

const record = (icao24: string, n: number, over: Partial<FlightRecord> = {}): FlightRecord => ({
  id: `${DATE}/${icao24}/${n}`, icao24, cs: 'KLM602', r: 'PH-BHO', ty: 'B789', al: 'KLM',
  dep: { ap: 'KLAX', t: T0 + n * 1000, conf: 'inferred' }, arr: { ap: 'EHAM', t: T0 + n * 1000 + 500, conf: 'ground' },
  km: 8960, maxAltFt: 39_000, hours: [0, 1], ...over,
});

describe('flight index', () => {
  it('returns the records it was given, in the order they took off', () => {
    const records = [
      record('484f6a', 2),
      record('484f6a', 10, { hours: [0, 22, 23] }),
      record('a00001', 1, { r: null, ty: null, cs: null, al: null, dep: { ap: null, t: T0 - 40, conf: 'unknown' } }),
      record('a00002', 1, { cs: 'N123AB', al: null, dep: { ap: null, t: T0 + 1000, conf: 'unknown' }, hours: [] }),
    ];
    const index = JSON.parse(JSON.stringify(encodeFlights(DATE, records)));
    expect(index.aircraft[3]).toEqual([2, 1, 1]);
    expect(decodeFlights(index).map(({ id }) => id.slice(DATE.length + 1))).toEqual(['a00001/1', 'a00002/1', '484f6a/2', '484f6a/10']);
    expect(decodeFlights(index)).toEqual(expect.arrayContaining(records));
  });

  it('refuses ids it could not restore', () => {
    expect(() => encodeFlights(DATE, [record('484f6a', 1, { id: 'other/484f6a/1' })])).toThrow(/unexpected flight id/);
  });
});
