import { describe, expect, it } from 'vitest';
import { groundMach, horizonDipDegrees, standardAtmosphere } from '../../src/sim/atmosphere';
import { Fleet, HIDDEN, PROJECTED, RECORDED } from '../../src/sim/fleet';
import { advance, distanceM, fromNormal, headingDelta, toNormal } from '../../src/sim/geodesy';
import { daylightAt, subsolarPoint, sunElevation } from '../../src/sim/solar';
import { timeWindow } from '../../src/sim/timeWindow';
import type { Flight, FlightTrackPoint } from '../../src/types/flight';

const OPTIONS = { project: true, horizonS: 3600, tailS: 0 };

function flight(id: string, track: FlightTrackPoint[], extra: Partial<Flight> = {}): Flight {
  const last = track[track.length - 1];
  return {
    icao24: id, callsign: id, originCountry: '', longitude: last.longitude, latitude: last.latitude,
    baroAltitude: last.altitude, velocity: last.speed ?? null, trueTrack: last.heading ?? null,
    onGround: false, lastContact: last.timestamp, track, ...extra,
  };
}

/** Samples of a great circle flown at a constant speed. */
function cruise(lon: number, lat: number, heading: number, speed: number, times: number[], altitude = 11_000): FlightTrackPoint[] {
  return times.map((t) => {
    const leg = advance(toNormal(lon, lat), heading, speed * (t - times[0]));
    const [longitude, latitude] = fromNormal(...leg.normal);
    return { longitude, latitude, altitude, timestamp: t, speed, heading: leg.heading };
  });
}

describe('geodesy', () => {
  it('advances a quarter of the way round the equator', () => {
    const leg = advance(toNormal(0, 0), 90, (Math.PI / 2) * 6_371_008.8);
    const [lon, lat] = fromNormal(...leg.normal);
    expect(lon).toBeCloseTo(90, 6);
    expect(lat).toBeCloseTo(0, 6);
    expect(leg.heading).toBeCloseTo(90, 6);
  });

  it('turns the heading along a great circle, as a flight from Chicago to London does', () => {
    const [lon, lat] = [-87.9, 41.98];
    const leg = advance(toNormal(lon, lat), 48, 6_360_000);
    expect(headingDelta(48, leg.heading)).toBeGreaterThan(40);
    expect(distanceM([lon, lat], fromNormal(...leg.normal))).toBeCloseTo(6_360_000, -1);
  });

  it('measures the short way between headings', () => {
    expect(headingDelta(350, 10)).toBe(20);
    expect(headingDelta(10, 350)).toBe(-20);
  });
});

describe('standard atmosphere', () => {
  it('matches published values at sea level and the tropopause', () => {
    expect(standardAtmosphere(0).speedOfSoundMs).toBeCloseTo(340.29, 1);
    expect(standardAtmosphere(11_000).pressurePa).toBeCloseTo(22_632, -1);
    expect(standardAtmosphere(11_000).temperatureK).toBeCloseTo(216.65, 2);
    expect(standardAtmosphere(15_000).pressurePa).toBeCloseTo(12_045, -1);
  });

  it('gives an airliner cruise near Mach 0.85 at 250 m/s', () => {
    expect(groundMach(250, 11_000)).toBeCloseTo(0.847, 2);
  });
});

describe('sun', () => {
  it('stands over the tropics at the solstices and near the equator at the equinox', () => {
    expect(subsolarPoint(Date.UTC(2026, 5, 21, 12))[1]).toBeCloseTo(23.43, 1);
    expect(subsolarPoint(Date.UTC(2026, 11, 21, 12))[1]).toBeCloseTo(-23.43, 1);
    expect(Math.abs(subsolarPoint(Date.UTC(2026, 2, 20, 14, 46))[1])).toBeLessThan(0.05);
  });

  it('follows the equation of time: noon at Greenwich is about 16 minutes early in early November', () => {
    const [lon] = subsolarPoint(Date.UTC(2026, 10, 3, 12));
    expect(lon).toBeCloseTo(-4.1, 0);
  });

  it('keeps the sun up longer at altitude', () => {
    expect(horizonDipDegrees(11_000)).toBeCloseTo(3.36, 1);
    const time = Date.UTC(2026, 2, 20, 18, 10);
    let lon = 0;
    while (sunElevation(lon, 0, time) > -3) lon += 0.1;
    expect(daylightAt(lon, 0, 0, time)).toBe('twilight');
    expect(daylightAt(lon, 0, 11_000, time)).toBe('day');
  });
});

describe('Fleet, between observations', () => {
  it('knows when a flight that lands was still in the air', () => {
    const points = cruise(0, 50, 90, 200, [0, 60, 120, 180]).map((point, i) => ({ ...point, altitude: [3000, 1500, 0, 0][i] }));
    const fleet = new Fleet([flight('a', points, { onGround: true })]);
    expect([0, 60, 119, 121, 180, 240].map((time) => fleet.sample('a', time, OPTIONS)?.onGround)).toEqual([false, false, false, true, true, true]);
    expect(fleet.evaluate(60, OPTIONS).onGround[0]).toBe(0);
    expect(fleet.evaluate(180, OPTIONS).onGround[0]).toBe(1);
  });

  it('believes the report of an aircraft seen once', () => {
    const fleet = new Fleet([
      flight('low', cruise(0, 50, 90, 70, [0], 0)),
      flight('parked', cruise(1, 50, 90, 0, [0], 0), { onGround: true }),
    ]);
    expect(['low', 'parked'].map((id) => fleet.sample(id, 0, OPTIONS)?.onGround)).toEqual([false, true]);
  });

  it('passes through every recorded point', () => {
    const track = cruise(10, 50, 70, 240, [0, 20, 55, 90]);
    const fleet = new Fleet([flight('a', track)]);
    for (const point of track) {
      const sample = fleet.sample('a', point.timestamp, OPTIONS)!;
      expect(distanceM([sample.longitude, sample.latitude], [point.longitude, point.latitude])).toBeLessThan(0.5);
      expect(sample.source).toBe(RECORDED);
    }
  });

  it('stays on a great circle at the flown speed, heading and zero bank', () => {
    const fleet = new Fleet([flight('a', cruise(10, 50, 70, 240, [0, 30, 60, 90]))]);
    const truth = cruise(10, 50, 70, 240, [0, 41])[1];
    const sample = fleet.sample('a', 41, OPTIONS)!;
    expect(distanceM([sample.longitude, sample.latitude], [truth.longitude, truth.latitude])).toBeLessThan(2);
    expect(sample.speedMs).toBeCloseTo(240, 0);
    expect(headingDelta(truth.heading!, sample.headingDeg)).toBeCloseTo(0, 1);
    expect(Math.abs(sample.bankDeg)).toBeLessThan(0.5);
  });

  it('banks right in a right turn, by the coordinated-turn angle', () => {
    // 3 degrees per second at 120 m/s: tan(bank) = 120 * 0.05236 / 9.80665, so 32.6 degrees, capped at 30.
    const turn = (rate: number) => {
      const track: FlightTrackPoint[] = [];
      let n = toNormal(0, 45);
      let heading = 0;
      for (let t = 0; t <= 60; t++) {
        if (t % 5 === 0) {
          const [longitude, latitude] = fromNormal(...n);
          track.push({ longitude, latitude, altitude: 2_000, timestamp: t });
        }
        n = advance(n, heading + rate / 2, 120).normal;
        heading += rate;
      }
      return new Fleet([flight('t', track)]).sample('t', 32, OPTIONS)!;
    };
    expect(turn(1).bankDeg).toBeGreaterThan(9);
    expect(turn(1).bankDeg).toBeLessThan(15);
    expect(turn(3).bankDeg).toBe(30);
    expect(turn(-1).bankDeg).toBeLessThan(-9);
  });

  it('crosses the antimeridian without going the long way round', () => {
    const fleet = new Fleet([flight('a', cruise(179.9, 10, 90, 250, [0, 60, 120, 180]))]);
    for (let t = 0; t <= 180; t += 10) {
      const sample = fleet.sample('a', t, OPTIONS)!;
      expect(Math.abs(sample.longitude)).toBeGreaterThan(179);
      expect(sample.speedMs).toBeCloseTo(250, 0);
    }
  });
});

describe('Fleet, past the last observation', () => {
  it('dead-reckons along the great circle and says so', () => {
    const fleet = new Fleet([flight('a', cruise(-30, 50, 80, 250, [0, 15, 30]))]);
    const truth = cruise(-30, 50, 80, 250, [0, 1830])[1];
    const sample = fleet.sample('a', 1830, OPTIONS)!;
    expect(sample.source).toBe(PROJECTED);
    expect(sample.projectedS).toBe(1800);
    expect(distanceM([sample.longitude, sample.latitude], [truth.longitude, truth.latitude])).toBeLessThan(500);
    expect(fleet.evaluate(1830, OPTIONS).certainty[0]).toBeCloseTo(0.725, 3);
  });

  it('never projects when projection is off, past the horizon, or after contact was lost', () => {
    const track = cruise(0, 0, 90, 250, [0, 15, 30]);
    const fleet = new Fleet([
      flight('air', track),
      flight('parked', track, { onGround: true }),
      flight('lost', cruise(0, 0, 90, 250, [0, 15]).map((p) => ({ ...p, timestamp: p.timestamp - 900 }))),
    ]);
    expect(fleet.sample('air', 600, { ...OPTIONS, project: false })).toBeNull();
    expect(fleet.sample('air', 30 + 3601, OPTIONS)).toBeNull();
    const parked = fleet.sample('parked', 600, OPTIONS)!;
    expect(distanceM([parked.longitude, parked.latitude], [track[2].longitude, track[2].latitude])).toBeLessThan(1);
    expect(fleet.sample('lost', 600, OPTIONS)).toBeNull();
    expect([...fleet.evaluate(600, OPTIONS).source]).toEqual([PROJECTED, PROJECTED, HIDDEN]);
  });

  it('levels a climb off below the ceiling and ends a descent near the ground', () => {
    const climbing = cruise(0, 0, 90, 200, [0, 15, 30]).map((p, i) => ({ ...p, altitude: 9_000 + i * 150 }));
    const descending = climbing.map((p, i) => ({ ...p, altitude: 3_000 - i * 120 }));
    const fleet = new Fleet([flight('up', climbing), flight('down', descending)]);
    expect(fleet.sample('up', 1_800, OPTIONS)!.altitudeM).toBeGreaterThan(10_500);
    expect(fleet.sample('up', 1_800, OPTIONS)!.altitudeM).toBeLessThanOrEqual(13_100);
    expect(fleet.sample('down', 200, OPTIONS)!.altitudeM).toBeCloseTo(2_760 - 8 * 170, 0);
    expect(fleet.sample('down', 400, OPTIONS)).toBeNull();
  });

  it('unwinds a turn instead of circling forever', () => {
    const track = cruise(0, 45, 90, 200, [0, 15, 30]);
    track[1].heading = 70;
    track[2].heading = 90;
    const sample = new Fleet([flight('a', track)]).sample('a', 1_230, OPTIONS)!;
    // 20 degrees in 15 s decays over 45 s: 60 degrees more, plus great-circle convergence.
    expect(headingDelta(150, sample.headingDeg)).toBeLessThan(8);
    expect(Math.abs(sample.bankDeg)).toBeLessThan(0.1);
  });
});

describe('timeWindow', () => {
  const fleet = new Fleet([flight('a', cruise(0, 0, 90, 250, [100, 115, 130]))]);
  it('adds an hour of projection after the recording', () => {
    expect(timeWindow(fleet, true)).toEqual({ start: 100_000, recordedEnd: 130_000, end: 3_730_000 });
  });
  it('stops at the recording when projection is off or the next hour was recorded', () => {
    expect(timeWindow(fleet, false)!.end).toBe(130_000);
    expect(timeWindow(fleet, true, true)!.end).toBe(130_000);
    expect(timeWindow(new Fleet([]), true)).toBeNull();
  });
});
