import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAYBACK_SPEED, flightAtTime, PLAYBACK_SPEEDS } from '../../src/utils/playback';
import type { Flight } from '../../src/types/flight';

const flight: Flight = {
  icao24: 'abc', callsign: 'TEST1', originCountry: '', longitude: -179, latitude: 12,
  baroAltitude: 2000, velocity: 100, trueTrack: 90, onGround: false, lastContact: 120,
  track: [
    { longitude: 179, latitude: 10, altitude: 1000, timestamp: 100 },
    { longitude: -179, latitude: 12, altitude: 2000, timestamp: 120 },
  ],
};

describe('flightAtTime', () => {
  it('interpolates across the dateline the short way', () => {
    const midpoint = flightAtTime(flight, new Date(110_000));
    expect(Math.abs(midpoint.longitude)).toBeCloseTo(180, 1);
    expect(midpoint.latitude).toBeCloseTo(11, 2);
    expect(midpoint.baroAltitude).toBe(1500);
    expect(midpoint.lastContact).toBe(110);
  });

  it('never invents a position before or after the recording', () => {
    expect(flightAtTime(flight, new Date(0))).toMatchObject({ longitude: 179, latitude: 10, lastContact: 100 });
    expect(flightAtTime(flight, new Date(200_000))).toMatchObject({ longitude: -179, latitude: 12, lastContact: 120 });
  });

  it('gives the speed and heading of that moment, not those the flight ended with', () => {
    const [from, to] = flight.track!;
    const track = [{ ...from, speed: 80, heading: 350 }, { ...to, speed: 100, heading: 20 }];
    expect(flightAtTime({ ...flight, track }, new Date(105_000))).toMatchObject({ velocity: 85, trueTrack: 357.5 });
    expect(flightAtTime(flight, new Date(105_000))).toMatchObject({ velocity: 100, trueTrack: 90 });
  });

  it('leaves a flight without a track, or without a time, as it is', () => {
    const untracked = { ...flight, track: undefined };
    expect(flightAtTime(untracked, new Date(110_000))).toBe(untracked);
    expect(flightAtTime(flight, null)).toBe(flight);
  });
});

it('offers real time first and starts at a speed on the list', () => {
  expect(PLAYBACK_SPEEDS[0]).toBe(1);
  expect([...PLAYBACK_SPEEDS]).toEqual([...PLAYBACK_SPEEDS].sort((a, b) => a - b));
  expect(PLAYBACK_SPEEDS).toContain(DEFAULT_PLAYBACK_SPEED);
});
