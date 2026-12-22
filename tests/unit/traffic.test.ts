import { describe, expect, it } from 'vitest';
import { indexTraffic } from '../../src/search/traffic';
import { Fleet } from '../../src/sim/fleet';
import type { Flight } from '../../src/types/flight';

describe('indexTraffic', () => {
  it('leaves the speed out when none was usable, instead of calling it zero', () => {
    const at = (speed: number): Flight => ({
      icao24: `at${speed}`, callsign: null, originCountry: '', longitude: 10, latitude: 50, baroAltitude: 10_668,
      velocity: speed, trueTrack: 90, onGround: false, lastContact: 40,
      track: [0, 40].map((timestamp) => ({ longitude: 10, latitude: 50, altitude: 10_668, timestamp, speed, heading: 90 })),
    });
    const flights = [at(600), at(240)];
    const map = new Map(flights.map((flight) => [flight.icao24, flight]));
    const index = indexTraffic(map, { fleet: new Fleet(flights), project: true, time: 20_000 });
    expect(index.flights.map((flight) => flight.velocity)).toEqual([null, 240]);
  });
});
