import { describe, expect, it } from 'vitest';
import { groundMach, horizonDipDegrees, standardAtmosphere } from '../../src/sim/atmosphere';
import { Fleet, HIDDEN, PROJECTED, RECORDED } from '../../src/sim/fleet';
import { SILENCE_LIMIT_S } from '../../src/sim/silence';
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

  describe('across a silence of two hours', () => {
    const AWAY = 7200;
    const out = (altitudes: [number, number], flownS: number): FlightTrackPoint[] => {
      const [first, second] = [0, flownS].map((s) => cruise(0, 50, 90, 230, [0, s || 1])[s ? 1 : 0]);
      return [{ ...first, altitude: altitudes[0] }, { ...second, altitude: altitudes[1], timestamp: AWAY }];
    };
    const at = (track: FlightTrackPoint[], time: number) => new Fleet([flight('a', track)]).sample('a', time, OPTIONS);

    it('flies an aircraft on, less firmly drawn, if it came out where its speed would have taken it', () => {
      const track = out([11_000, 10_000], AWAY);
      const middle = at(track, AWAY / 2)!;
      expect(middle.source).toBe(RECORDED);
      expect(distanceM([0, 50], [middle.longitude, middle.latitude])).toBeCloseTo((230 * AWAY) / 2, -3);
      const fleet = new Fleet([flight('a', track)]);
      expect(fleet.evaluate(60, OPTIONS).certainty[0]).toBe(1);
      expect(fleet.evaluate(AWAY / 2, OPTIONS).certainty[0]).toBeLessThan(0.7);
      expect(fleet.evaluate(AWAY - 60, OPTIONS).certainty[0]).toBe(1);
    });

    it.each([
      ['came out too close to have flown all the time', [11_000, 10_000], 900],
      ['landed out of range', [3000, 0], AWAY],
      ['took off out of range', [0, 3000], AWAY],
      ['appeared at another airport', [0, 0], AWAY],
    ] as [string, [number, number], number][])('holds, then hides, an aircraft that %s', (_, altitudes, flownS) => {
      const track = out(altitudes, flownS);
      for (const [time, index] of [[SILENCE_LIMIT_S, 0], [AWAY - SILENCE_LIMIT_S, 1]]) {
        const held = at(track, time)!;
        expect(held.source).toBe(RECORDED);
        expect(distanceM([held.longitude, held.latitude], [track[index].longitude, track[index].latitude])).toBeLessThan(1);
        expect(held.onGround).toBe(altitudes[index] === 0);
      }
      expect(at(track, SILENCE_LIMIT_S + 1)?.source ?? HIDDEN).toBe(HIDDEN);
      expect(at(track, AWAY - SILENCE_LIMIT_S - 1)?.source ?? HIDDEN).toBe(HIDDEN);
    });

    it('leaves a parked aircraft where it stands', () => {
      const parked = at(out([0, 0], 2), AWAY / 2)!;
      expect(parked).toMatchObject({ source: RECORDED, onGround: true, speedMs: 0 });
    });
  });

  it('draws no trail back over a silence of which nothing is known', () => {
    const before = cruise(0, 50, 90, 230, [0, 60]);
    const after = cruise(8, 50, 90, 230, [9000, 9100, 9200]);
    const fleet = new Fleet([flight('away', [...before, ...after])]);
    const trail = (time: number) => {
      const { position, tail } = fleet.evaluate(time, { project: false, horizonS: 0, tailS: 600 });
      return Math.hypot(position[0] - tail[0], position[1] - tail[1], position[2] - tail[2]);
    };
    expect(trail(8950)).toBe(0);
    expect(trail(9100) / 23_000).toBeCloseTo(1, 1);
    expect(trail(60) / 13_800).toBeCloseTo(1, 1);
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

  it('rolls into and out of turns without a jump at any observation, and flies long gaps level', () => {
    const track: FlightTrackPoint[] = [];
    let n = toNormal(0, 45);
    let heading = 0;
    let t = 0;
    // Uneven spacing and rounded times, with turns both ways, as a thinned-out track has.
    for (const [seconds, rate] of [[12, 0], [9, 1.5], [21, 1.2], [7, 0], [16, -1.4], [30, -0.6], [11, 0.9], [400, 0], [15, 0]]) {
      const [longitude, latitude] = fromNormal(...n);
      track.push({ longitude, latitude, altitude: 2_000, timestamp: Math.round(t) });
      for (let step = 0; step < seconds; step++) {
        n = advance(n, heading + rate / 2, 120.4).normal;
        heading += rate;
      }
      t += seconds * 1.01;
    }
    const fleet = new Fleet([flight('t', track)]);
    const bank = (time: number) => fleet.sample('t', time, OPTIONS)!.bankDeg;
    for (const { timestamp } of track.slice(1, -1)) expect(Math.abs(bank(timestamp + 0.05) - bank(timestamp - 0.05))).toBeLessThan(0.5);
    expect(Math.max(...track.map((point) => bank(point.timestamp)))).toBeGreaterThan(8);
    expect(Math.min(...track.map((point) => bank(point.timestamp)))).toBeLessThan(-5);
    expect(bank(track[7].timestamp + 200)).toBeCloseTo(0, 6);
  });

  it('gives the reported speed and heading at an observation, however badly the positions are timed', () => {
    const track = cruise(10, 50, 350, 220, [0, 20, 40, 44]).map((point, i) => ({
      ...point, timestamp: [0, 18, 41, 43][i], speed: [210, 214, 219, 220][i], heading: [350, 355, 2, 4][i],
    }));
    const fleet = new Fleet([flight('a', track)]);
    for (const point of track) {
      const sample = fleet.sample('a', point.timestamp, OPTIONS)!;
      expect(sample.speedMs).toBeCloseTo(point.speed, 3);
      expect(headingDelta(point.heading, sample.headingDeg)).toBeCloseTo(0, 3);
    }
    const between = fleet.sample('a', 29.5, OPTIONS)!;
    expect(between.speedMs).toBeCloseTo(216.5, 3);
    expect(headingDelta(358.5, between.headingDeg)).toBeCloseTo(0, 3);
  });

  it('does not take a missing or impossible velocity for a report', () => {
    const track = cruise(10, 50, 70, 240, [0, 20, 40]);
    track[1] = { ...track[1], speed: 0, heading: 0 };
    track[2] = { ...track[2], speed: 1_200 };
    const fleet = new Fleet([flight('a', track), flight('b', track.slice(1))]);
    for (const time of [0, 20, 40, 60]) {
      expect(fleet.sample('a', time, OPTIONS)!.speedMs).toBeCloseTo(240, 0);
      expect(Math.abs(headingDelta(70, fleet.sample('a', time, OPTIONS)!.headingDeg))).toBeLessThan(1);
    }
    // Without a single believable report, the distance covered has to do.
    expect(fleet.sample('b', 30, OPTIONS)!.speedMs).toBeCloseTo(240, 0);
  });

  it('admits that it has no speed when the only report is impossible and the position is frozen', () => {
    const frozen = cruise(10, 50, 70, 0, [0, 20, 40]).map((point) => ({ ...point, speed: 600 }));
    const down = frozen.map((point) => ({ ...point, altitude: 0 }));
    const reported = cruise(10, 50, 70, 0, [0, 20, 40]).map((point) => ({ ...point, speed: 12 }));
    const fleet = new Fleet([
      flight('frozen', frozen), flight('once', frozen.slice(0, 1)), flight('moving', cruise(10, 50, 70, 240, [0, 20, 40]).map((point) => ({ ...point, speed: 600 }))),
      flight('hovering', reported), flight('down', down, { onGround: true }),
    ]);
    expect(['frozen', 'once', 'moving', 'hovering', 'down'].map((id) => fleet.sample(id, 0, OPTIONS)!.speedKnown)).toEqual([false, false, true, true, true]);
  });

  it('keeps an aircraft still while it is parked between two taxi runs', () => {
    const taxi = { longitude: 10, latitude: 50, altitude: 0, speed: 9 };
    const fleet = new Fleet([flight('a', [
      { ...taxi, timestamp: 0, heading: 80 }, { ...taxi, timestamp: 1_800, heading: 80 },
    ], { onGround: true })]);
    expect([0, 900, 1_800].map((time) => fleet.sample('a', time, OPTIONS)!.speedMs)).toEqual([9, 0, 9]);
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

  it('shows every carried aircraft until the same moment, each less certain with its own age', () => {
    const early = cruise(0, 50, 90, 250, [0, 15, 30]);
    const late = cruise(40, 50, 90, 250, [60, 75, 90]);
    const fleet = new Fleet([
      flight('early', early), flight('late', late), flight('parked', early.map((point) => ({ ...point, altitude: 0, speed: 0 })), { onGround: true }),
    ]);
    const end = timeWindow(fleet, true)!.end / 1000;
    expect([...fleet.evaluate(end, OPTIONS).source]).toEqual([PROJECTED, PROJECTED, PROJECTED]);
    expect([...fleet.evaluate(end + 1, OPTIONS).source]).toEqual([HIDDEN, HIDDEN, HIDDEN]);
    const { certainty } = fleet.evaluate(1_000, OPTIONS);
    expect(certainty[0]).toBeLessThan(certainty[1]);
    expect(fleet.sample('early', end, OPTIONS)!.projectedS).toBe(3_660);
  });

  it('carries position, speed, heading and bank on without a jump', () => {
    // Left and right turns, with timestamps a second out, as whole-second reports are.
    for (const rate of [-0.5, 0.5]) {
      const track: FlightTrackPoint[] = [];
      let n = toNormal(20, 45);
      let heading = 80;
      for (let t = 0; t <= 31; t++) {
        if ([0, 24, 31].includes(t)) {
          const [longitude, latitude] = fromNormal(...n);
          track.push({ longitude, latitude, altitude: 9_000, timestamp: t === 24 ? 25 : t, speed: 300 + t / 10, heading });
        }
        n = advance(n, heading + rate / 2, 300).normal;
        heading += rate;
      }
      const fleet = new Fleet([flight('a', track)]);
      const [before, after] = [30.99, 31.01].map((time) => fleet.sample('a', time, OPTIONS)!);
      expect([before.source, after.source]).toEqual([RECORDED, PROJECTED]);
      expect(distanceM([before.longitude, before.latitude], [after.longitude, after.latitude])).toBeLessThan(10);
      expect(after.speedMs).toBeCloseTo(before.speedMs, 1);
      expect(headingDelta(before.headingDeg, after.headingDeg)).toBeCloseTo(0, 1);
      expect(after.bankDeg).toBeCloseTo(before.bankDeg, 0);
      for (const time of [26, 28, 30, 32, 34]) expect(Math.sign(fleet.sample('a', time, OPTIONS)!.bankDeg)).toBe(Math.sign(rate));
    }
  });

  it.each([
    ['on the runway', 0, 73, 0], ['on short final', 145, 70, SILENCE_LIMIT_S], ['level on the approach', 760, 90, SILENCE_LIMIT_S],
  ])('does not send an aircraft %s on across the country', (_, altitude, speed, projectableS) => {
    const fleet = new Fleet([flight('a', cruise(51.6, 25.3, 158, speed, [0], altitude))]);
    expect(fleet.projectableS).toBe(projectableS);
    // The clock runs as far as there is something to see, and no further.
    const landing = timeWindow(new Fleet([flight('a', cruise(51.6, 25.3, 158, speed, [0, 5], altitude))]), true)!;
    expect(landing.end - landing.recordedEnd).toBe(projectableS * 1000);
    expect(fleet.sample('a', SILENCE_LIMIT_S, OPTIONS)!.source).toBe(altitude > 0 ? PROJECTED : RECORDED);
    expect(fleet.sample('a', SILENCE_LIMIT_S + 1, OPTIONS)).toBeNull();
  });

  it('brings an aircraft on its approach down along its course, then stops it there', () => {
    const track = cruise(-0.4, 51.5, 90, 70, [0], 150);
    const fleet = new Fleet([flight('a', track)]);
    const flown = (time: number) => {
      const { longitude, latitude } = fleet.sample('a', time, OPTIONS)!;
      return distanceM([track[0].longitude, track[0].latitude], [longitude, latitude]);
    };
    // One report gives no descent rate, so it follows the standard 3 degree slope: 150 m in 2,862 m, or 40.9 s.
    const halfway = fleet.sample('a', 20, OPTIONS)!;
    expect(halfway.altitudeM).toBeCloseTo(76.6, 0);
    expect(halfway.onGround).toBe(false);
    expect(flown(20)).toBeCloseTo(1_400, -1);
    const down = fleet.sample('a', 60, OPTIONS)!;
    expect(down).toMatchObject({ onGround: true, altitudeM: 0, speedMs: 0, verticalMs: 0, projectedS: 60 });
    expect(flown(60)).toBeCloseTo(2_862, -1);
    expect(flown(80)).toBeCloseTo(flown(60), 3);
    expect(fleet.sample('a', 60, { ...OPTIONS, project: false })!.source).toBe(RECORDED);
  });

  it('keeps a low aircraft level when two reports show it level', () => {
    const fleet = new Fleet([flight('a', cruise(-122.4, 45.5, 90, 47, [0, 31], 221))]);
    expect(fleet.sample('a', 31 + SILENCE_LIMIT_S, OPTIONS)).toMatchObject({ onGround: false, altitudeM: 221, verticalMs: 0 });
    expect(fleet.sample('a', 32 + SILENCE_LIMIT_S, OPTIONS)).toBeNull();
  });

  it.each([
    // A normal descent stays within the noise over a second, so the last two reports alone cannot call it level.
    ['by the standard slope when its reports are a second apart', [0, 1], [122, 114], -72 * Math.tan(Math.PI / 60)],
    ['by an earlier report when the last two are close', [0, 23, 31], [945, 792, 785], -160 / 31],
  ])('brings an approach down %s', (_, times, altitudes, rate) => {
    const track = cruise(-0.4, 51.5, 90, 72, times).map((point, i) => ({ ...point, altitude: altitudes[i] }));
    const fleet = new Fleet([flight('a', track)]);
    const last = altitudes.length - 1;
    expect(fleet.sample('a', times[last] + 10, OPTIONS)!.altitudeM).toBeCloseTo(altitudes[last] + 10 * rate, 0);
  });

  it('takes the descent rate of an approach from its reports when there are two', () => {
    const track = cruise(-0.4, 51.5, 90, 70, [0, 20], 400).map((point, i) => ({ ...point, altitude: 400 - i * 120 }));
    const fleet = new Fleet([flight('a', track)]);
    expect(fleet.sample('a', 40, OPTIONS)!.altitudeM).toBeCloseTo(160, 0);
    expect(fleet.sample('a', 70, OPTIONS)!.onGround).toBe(true);
  });

  it('projects low aircraft that are climbing, or too slow to be on an airliner approach', () => {
    const climbing = cruise(0, 50, 90, 80, [0, 15]).map((point, i) => ({ ...point, altitude: 150 + i * 120 }));
    const fleet = new Fleet([flight('up', climbing), flight('light', cruise(0, 50, 90, 45, [0, 15], 760))]);
    expect([...fleet.evaluate(600, OPTIONS).source]).toEqual([PROJECTED, PROJECTED]);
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
    // 20 degrees in 15 s decays over 10 s: 13 degrees more, and 2 as the meridians converge over 240 km.
    expect(Math.abs(headingDelta(105.4, sample.headingDeg))).toBeLessThan(1);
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
    expect(timeWindow(fleet, true, 1)!.end).toBe(130_000);
    expect(timeWindow(new Fleet([]), true)).toBeNull();
  });
  it('keeps the last hour of a day to itself, and still projects from it', () => {
    const hour = 3_600;
    const parked: FlightTrackPoint[] = [14 * hour, 23.5 * hour].map((timestamp) => ({ longitude: 5, latitude: 5, altitude: 0, timestamp, speed: 0, heading: 0 }));
    const last = new Fleet([flight('a', cruise(0, 0, 90, 250, [23 * hour, 23.5 * hour, 24 * hour - 10])), flight('b', parked)]);
    const recordedEnd = (24 * hour - 10) * 1_000;
    expect(timeWindow(last, true, null, 24)).toEqual({ start: 23 * hour * 1_000, recordedEnd, end: recordedEnd + hour * 1_000 });
  });
  it('keeps to its own hour when the next one was recorded, though some observations reach past it', () => {
    const hour = 3_600;
    const reaching = new Fleet([flight('a', cruise(0, 0, 90, 250, [23 * hour - 50, 23.5 * hour, 24 * hour + 40]))]);
    const [start, end] = [23 * hour * 1_000, 24 * hour * 1_000];
    expect(timeWindow(reaching, true, 24)).toEqual({ start, recordedEnd: end, end, endsAtHour: true });
    const day = 1_791_763_200;
    const exact = new Fleet([flight('a', cruise(0, 0, 90, 250, [day + 7 * hour, day + 8 * hour]))]);
    expect(timeWindow(exact, true, 8)).toEqual({ start: (day + 7 * hour) * 1_000, recordedEnd: (day + 8 * hour) * 1_000, end: (day + 8 * hour) * 1_000, endsAtHour: true });
  });
});
