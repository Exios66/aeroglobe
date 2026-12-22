import { describe, expect, it } from 'vitest';
import { rankAirports } from '../../src/globe/airportLayer';
import type { AirportRow } from '../../src/services/staticData';

const airport = (icao: string, iata: string | null, lat: number, lon: number, name = `${icao} Airport`): AirportRow =>
  [icao, iata, name, '', 'XX', lat, lon, 0, null];

describe('rankAirports', () => {
  it('puts listed majors first, whatever order they arrive in', () => {
    const ranked = rankAirports([
      airport('AAAA', 'QQA', 10, 10),
      airport('EGLL', 'LHR', 51.47, -0.45),
      airport('EBBR', 'BRU', 50.9, 4.48),
    ]);
    expect(ranked.map(({ row, prominence }) => [row[0], prominence])).toEqual([['EGLL', 0], ['EBBR', 1], ['AAAA', 1]]);
  });

  it('thins fields that crowd a more prominent one', () => {
    const ranked = rankAirports([
      airport('EGLL', 'LHR', 51.47, -0.45),
      airport('EGWU', 'NHT', 51.55, -0.42),
      airport('EGTE', 'EXT', 50.73, -3.41),
    ]);
    const level = Object.fromEntries(ranked.map(({ row, prominence }) => [row[0], prominence]));
    expect(level).toEqual({ EGLL: 0, EGTE: 2, EGWU: 3 });
  });

  it('prefers a field named international among close neighbours', () => {
    const ranked = rankAirports([
      airport('AAAA', 'QQA', 10, 10, 'Little Strip'),
      airport('BBBB', 'QQB', 10.1, 10, 'Somewhere International Airport'),
    ]);
    expect([ranked[0].row[0], ranked[0].prominence]).toEqual(['BBBB', 1]);
    expect(ranked[1].prominence).toBe(3);
  });

  it('keeps fields without an IATA code for the closest zoom, and drops those without a position', () => {
    const ranked = rankAirports([airport('ZZZZ', null, -40, -120), airport('YYYY', 'QQY', Number.NaN, 0)]);
    expect(ranked.map(({ row, prominence }) => [row[0], prominence])).toEqual([['ZZZZ', 3]]);
  });

  it('separates fields across the antimeridian by true distance', () => {
    const ranked = rankAirports([airport('AAAA', 'QQA', 0, 179.9), airport('BBBB', 'QQB', 0, -179.9)]);
    expect(ranked.map(({ prominence }) => prominence)).toEqual([1, 3]);
  });
});
