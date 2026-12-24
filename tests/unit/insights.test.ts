import { describe, expect, it } from 'vitest';
import type { AirlineRow, AirportRow } from '../../src/services/staticData';
import {
  airborneAt, busiestArea, daylitFlight, fastestFlight, highestFlight, lightSplit, openingTime, overNorthAtlantic, skyInsights,
  terminatorLongitude,
} from '../../src/sim/insights';
import { Fleet, HIDDEN } from '../../src/sim/fleet';
import { distanceM } from '../../src/sim/geodesy';
import { subsolarPoint, sunElevation } from '../../src/sim/solar';
import type { Flight } from '../../src/types/flight';

const NOW = Date.UTC(2026, 10, 8, 18, 58, 33);
const S = NOW / 1000;
let serial = 0;

function flight(partial: Partial<Flight> = {}): Flight {
  serial += 1;
  return {
    icao24: serial.toString(16).padStart(6, '0'), callsign: null, originCountry: '', longitude: 0, latitude: 0,
    baroAltitude: 10_000, velocity: 230, trueTrack: 90, onGround: false, lastContact: S, ...partial,
  };
}

const airport = (iata: string | null, city: string, lon: number, lat: number): AirportRow => (
  [`X${iata}`, iata, `${city} Airport`, city, 'XX', lat, lon, 0, null]
);

describe('airborneAt', () => {
  it('leaves out parked aircraft and those not heard from for minutes', () => {
    const flying = flight();
    const result = airborneAt([flying, flight({ onGround: true }), flight({ lastContact: S - 600 })], NOW);
    expect(result.map(({ icao24 }) => icao24)).toEqual([flying.icao24]);
  });

  it('places aircraft where they were at that time', () => {
    const track = [
      { longitude: 0, latitude: 10, altitude: 9_000, timestamp: S - 100 },
      { longitude: 2, latitude: 10, altitude: 9_000, timestamp: S + 100 },
    ];
    expect(airborneAt([flight({ longitude: 2, latitude: 10, track, lastContact: S + 100 })], NOW)[0].longitude).toBeCloseTo(1);
  });

  it('puts an aircraft where the globe does, across an ocean and next to a silence of which nothing is known', () => {
    const at = (longitude: number, latitude: number, seconds: number, speed = 240) => (
      { longitude, latitude, altitude: 11_000, timestamp: S + seconds, speed, heading: 90 }
    );
    const all = [
      flight({ track: [at(-74, 41, -12_000), at(2, 49, 12_000)], lastContact: S + 12_000 }),
      flight({ track: [at(10, 50, -60), at(12, 50, 9000)], lastContact: S + 9000 }),
    ];
    const fleet = new Fleet(all);
    const placed = airborneAt(all, NOW);
    expect(placed).toHaveLength(2);
    for (const { icao24, longitude, latitude } of placed) {
      const shown = fleet.sample(icao24, S, { project: false, horizonS: 0 })!;
      expect(distanceM([longitude, latitude], [shown.longitude, shown.latitude])).toBeLessThan(10);
    }
  });

  it('counts the aircraft the globe shows', () => {
    const all = [0, 60, 89, 91, 170, 400].map((silence) => flight({
      lastContact: S - silence, track: [{ longitude: 0, latitude: 10, altitude: 10_000, timestamp: S - silence, speed: 230, heading: 90 }],
    }));
    const drawn = new Fleet(all).evaluate(S, { project: true, horizonS: 3600, tailS: 0 }).source.filter((source) => source !== HIDDEN);
    expect(airborneAt(all, NOW)).toHaveLength(drawn.length);
    expect(drawn).toHaveLength(3);
  });
});

describe('daylight', () => {
  it('counts day under the Sun and night opposite it', () => {
    const [longitude, latitude] = subsolarPoint(NOW);
    const opposite = longitude > 0 ? longitude - 180 : longitude + 180;
    const split = lightSplit([flight({ longitude, latitude }), flight({ longitude: opposite, latitude: -latitude })], NOW);
    expect(split).toEqual({ day: 1, twilight: 0, night: 1 });
  });

  it.each(['dusk', 'dawn'] as const)('puts the Sun on the horizon at %s, on the right side of the world', (edge) => {
    const longitude = terminatorLongitude(28, NOW, edge)!;
    expect(sunElevation(longitude, 28, NOW)).toBeCloseTo(0, 6);
    const step = edge === 'dusk' ? 5 : -5;
    expect(sunElevation(longitude + step, 28, NOW)).toBeLessThan(0);
  });

  it('has no line inside a polar night', () => {
    expect(terminatorLongitude(85, NOW, 'dusk')).toBeNull();
  });
});

describe('extremes', () => {
  it('ignores readings no airliner or business jet could produce', () => {
    const honest = flight({ baroAltitude: 14_900, velocity: 240 });
    const quick = flight({ baroAltitude: 9_400, velocity: 321 });
    const list = [
      honest, quick,
      flight({ baroAltitude: 37_856, velocity: 208 }),
      flight({ baroAltitude: 11_500, velocity: 2_131 }),
      flight({ baroAltitude: 15_200, velocity: 20 }),
      flight({ baroAltitude: 900, velocity: 335 }),
      flight({ baroAltitude: null, velocity: null }),
    ];
    expect(highestFlight(list)).toBe(honest);
    expect(fastestFlight(list)).toBe(quick);
  });

  it('finds the fastest airline flight in full daylight', () => {
    const airlines = new Map<string, AirlineRow>([['AAL', ['AAL', 'AA', 'American Airlines', 'AMERICAN']]]);
    const [longitude, latitude] = subsolarPoint(NOW);
    const night = flight({ callsign: 'AAL1', velocity: 330, longitude: longitude + 180, latitude: -latitude });
    const unnamed = flight({ callsign: 'N280YB', velocity: 300, longitude, latitude });
    const named = flight({ callsign: 'AAL2', velocity: 290, longitude, latitude });
    const slower = flight({ callsign: 'AAL3', velocity: 280, longitude, latitude });
    expect(daylitFlight([night, unnamed, slower, named], NOW, airlines))
      .toEqual({ flight: named, operator: 'American Airlines', fastest: false });
    expect(daylitFlight([night, slower, named], NOW, airlines)).toMatchObject({ flight: named, fastest: true });
    expect(daylitFlight([night, unnamed], NOW, airlines)).toBeNull();
    expect(daylitFlight([night, named], NOW, new Map())).toBeNull();
  });

  it('passes over a faster flight that is about to go out of range', () => {
    const airlines = new Map<string, AirlineRow>([['AAL', ['AAL', 'AA', 'American Airlines', 'AMERICAN']]]);
    const [longitude, latitude] = subsolarPoint(NOW);
    const heardFor = (seconds: number, over: Partial<Flight>) => flight({
      longitude, latitude, lastContact: NOW / 1000 + seconds, ...over,
      track: Array.from({ length: seconds / 200 + 1 }, (_, i) => ({
        longitude, latitude, altitude: 11_000, timestamp: NOW / 1000 + i * 200, speed: 280, heading: 0,
      })),
    });
    const leaving = heardFor(400, { callsign: 'AAL1', velocity: 300 });
    const staying = heardFor(3000, { callsign: 'AAL2', velocity: 280 });
    expect(daylitFlight([leaving, staying], NOW, airlines)).toMatchObject({ flight: staying, fastest: false });
  });

  it('has no winner among implausible readings only', () => {
    expect(highestFlight([flight({ baroAltitude: 40_000 })])).toBeNull();
  });
});

describe('busiestArea', () => {
  const cluster = (longitude: number, latitude: number, size: number, altitude = 2_000) => (
    Array.from({ length: size }, (_, i) => flight({
      longitude: longitude + Math.cos(i) * 0.4, latitude: latitude + Math.sin(i) * 0.4, baroAltitude: altitude,
    }))
  );

  it('finds the densest patch and names it after its busiest airport, not the closest airfield', () => {
    const flights = [...cluster(-81.4, 28.4, 40), ...cluster(10, 50, 25), flight({ longitude: 100, latitude: 0 })];
    const area = busiestArea(flights, [
      airport('XXA', 'Tiny Field', -80.4, 28.4), airport('MCO', 'Orlando', -81.3, 28.4), airport('FRA', 'Frankfurt', 8.6, 50),
    ])!;
    expect(area.count).toBe(40);
    expect(area.city).toBe('Orlando');
    expect(distanceM([area.longitude, area.latitude], [-81.4, 28.4])).toBeLessThan(30_000);
  });

  it('names it by airline traffic and by city, not by the airfield with the most private flights', () => {
    const low = (count: number, longitude: number, latitude: number, callsign: string) => Array.from({ length: count }, () => (
      flight({ longitude, latitude, baroAltitude: 900, callsign })
    ));
    const airports = [airport('BIG', 'Big City', 0, 40), airport('ALS', 'Big City', 1, 40), airport('FLD', 'Fieldtown', 0.5, 40.6)];
    const sky = [...low(2, 0, 40, 'AAL1'), ...low(2, 1, 40, 'UAL2'), ...low(3, 0.5, 40.6, 'EJA12'), ...low(9, 0.5, 40.6, 'N123AB')];
    expect(busiestArea(sky, airports)?.city).toBe('Big City');
  });

  it('works across the antimeridian', () => {
    const area = busiestArea([...cluster(179.9, -18, 20), ...cluster(20, 0, 12)])!;
    expect(area.count).toBe(20);
    expect(Math.abs(area.longitude)).toBeGreaterThan(179);
    expect(area.city).toBeNull();
  });

  it('does not favour high latitudes for their narrow cells', () => {
    // The same number of aircraft, spread over far more kilometres near the equator than in Norway.
    const spread = (latitude: number, km: number) => Array.from({ length: 30 }, (_, i) => flight({
      longitude: ((i % 6) * km) / (111 * Math.cos((latitude * Math.PI) / 180)), latitude: latitude + (Math.floor(i / 6) * km) / 111,
    }));
    const area = busiestArea([...spread(0, 40), ...spread(68, 80)])!;
    expect(area.latitude).toBeLessThan(10);
  });

  it('is null for an empty sky', () => {
    expect(busiestArea([])).toBeNull();
  });
});

describe('airborneAt', () => {
  it('leaves out an aircraft while a long silence hides where it was, and keeps one crossing an ocean', () => {
    const seconds = NOW / 1000;
    const across = (id: string, degrees: number) => flight({
      icao24: id,
      track: [-3600, 3600].map((offset) => ({
        longitude: offset < 0 ? 0 : degrees, latitude: 0, altitude: 10_000, timestamp: seconds + offset, speed: 230, heading: 90,
      })),
    });
    const both = [across('landed', 0.5), across('ocean', 14.9)];
    expect(airborneAt(both, NOW).map(({ icao24 }) => icao24)).toEqual(['ocean']);
    expect(airborneAt(both, NOW + 3_600_000 - 60_000)).toHaveLength(2);
  });
});

describe('counts', () => {
  it('counts the North Atlantic by its bounds', () => {
    expect(overNorthAtlantic([
      flight({ longitude: -30, latitude: 52 }), flight({ longitude: -6, latitude: 52 }), flight({ longitude: -30, latitude: 20 }),
    ])).toHaveLength(1);
  });

  it('says how many of those over the ocean were out of range', () => {
    const at = (longitude: number, seconds: number) => ({ longitude, latitude: 52, altitude: 11_000, timestamp: S + seconds, speed: 240, heading: 90 });
    const crossing = flight({ track: [at(-50, -4000), at(-12, 6000)], lastContact: S + 6000 });
    const heard = flight({ track: [at(-30, -60), at(-29.6, 60)], lastContact: S + 60 });
    expect(skyInsights([crossing, heard], NOW)).toMatchObject({ northAtlantic: 2, northAtlanticUnheard: 1 });
  });

  it('keeps the light counts equal to the airborne count', () => {
    const all = [flight(), flight({ longitude: 170 }), flight({ onGround: true })];
    const insights = skyInsights(all, NOW);
    expect(insights.total).toBe(3);
    expect(insights.airborne).toBe(2);
    expect(insights.light.day + insights.light.twilight + insights.light.night).toBe(2);
  });
});

describe('openingTime', () => {
  it('opens at the end of the recording when a projection follows, else at its start', () => {
    expect(openingTime({ start: 1, recordedEnd: 5, end: 9 })).toBe(5);
    expect(openingTime({ start: 1, recordedEnd: 5, end: 5 })).toBe(1);
  });

  it('does not skip a long recording for a minute and a half of landings, nor a full hour ahead', () => {
    const hours = (n: number) => n * 3_600_000;
    expect(openingTime({ start: 0, recordedEnd: hours(1), end: hours(1) + 90_000 })).toBe(0);
    expect(openingTime({ start: 0, recordedEnd: 30_000, end: 120_000 })).toBe(30_000);
    expect(openingTime({ start: 0, recordedEnd: hours(3), end: hours(4) })).toBe(hours(3));
  });
});
