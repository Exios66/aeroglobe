// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FROM_ONE_REPORT, FROM_TWO_REPORTS, holdOut, recordingQuality, score, type HoldOutDesign } from '../../scripts/evaluation';
import { SILENCE_LIMIT_S } from '../../src/sim/fleet';
import { advance, fromNormal, headingDelta, toNormal } from '../../src/sim/geodesy';
import type { Flight, FlightTrackPoint } from '../../src/types/flight';

/** Reports of an aircraft flying from (10, 50) at a constant speed, turning `rate` degrees every second. */
function fly(times: number[], { altitude = 11_000, speed = 240, rate = 0 } = {}): FlightTrackPoint[] {
  let normal = toNormal(10, 50);
  let heading = 70;
  const track: FlightTrackPoint[] = [];
  for (let t = 0; t <= times[times.length - 1]; t++) {
    if (times.includes(t)) {
      const [longitude, latitude] = fromNormal(...normal);
      track.push({ longitude, latitude, altitude, timestamp: 1000 + t, speed, heading });
    }
    const leg = advance(normal, heading + rate / 2, speed);
    normal = leg.normal;
    heading = leg.heading + rate / 2;
  }
  return track;
}

/** As the app loads it: the state of the aircraft is the state in its last report. */
function flight(track: FlightTrackPoint[], icao24 = 'abc123'): Flight {
  const last = track[track.length - 1];
  return {
    icao24, callsign: null, originCountry: '', longitude: last.longitude, latitude: last.latitude,
    baroAltitude: last.altitude, velocity: last.speed ?? null, trueTrack: last.heading ?? null,
    onGround: last.altitude <= 0, lastContact: last.timestamp, track,
  };
}

const trial = (track: FlightTrackPoint[], design: HoldOutDesign = FROM_ONE_REPORT) => {
  const { trials } = holdOut([flight(track)], design);
  expect(trials).toHaveLength(1);
  return trials[0];
};

describe('holdOut', () => {
  it('scores a straight flight as exact for the model, and as the distance flown for one held still', () => {
    const { projected, gapS, errorM } = trial(fly([0, 30]));
    expect(projected).toBe(true);
    expect(gapS).toBe(30);
    expect(errorM.model).toBeLessThan(0.01);
    expect(errorM.constantVelocity).toBeLessThan(0.01);
    expect(errorM.heldStill).toBeCloseTo(7200, 0);
  });

  it('projects from the first report alone, so the middle one of three changes nothing', () => {
    const track = fly([0, 24, 31], { rate: 1 });
    expect(trial(track).errorM).toEqual(trial([track[0], track[2]]).errorM);
  });

  it('keeps the held-out report from the model, even where a flight repeats it as its current state', () => {
    const [first, last] = fly([0, 30]);
    // Were the last speed or heading used, the projection would move with them.
    const altered = trial([first, { ...last, speed: 100, heading: 250 }]);
    expect(altered.errorM.model).toBeLessThan(0.01);
    expect(trial([first, { ...last, longitude: last.longitude + 1 }]).errorM.model).toBeGreaterThan(60_000);
  });

  it('keeps an aircraft the model declines to project, scored where the model leaves it', () => {
    const slow = trial(fly([0, 30], { altitude: 400, speed: 20 }));
    expect(slow.projected).toBe(false);
    expect(slow.errorM.model).toBe(slow.errorM.heldStill);
    expect(slow.errorM.model).toBeCloseTo(600, 0);
  });

  it('judges each aircraft as if the recording had ended at its own report', () => {
    const late = fly([0, 30]).map((point) => ({ ...point, timestamp: point.timestamp + 10 * SILENCE_LIMIT_S }));
    const { trials } = holdOut([flight(fly([0, 30]), 'aaaaaa'), flight(late, 'bbbbbb')], FROM_ONE_REPORT);
    expect(trials.map(({ projected }) => projected)).toEqual([true, true]);
  });

  it('uses a turn between two reports to beat constant velocity on the third', () => {
    const { turnKnown, errorM } = trial(fly([0, 24, 31], { rate: 1 }), FROM_TWO_REPORTS);
    expect(turnKnown).toBe(true);
    expect(errorM.model).toBeLessThan(errorM.constantVelocity / 2);
    expect(trial(fly([0, 24, 31]), FROM_TWO_REPORTS).turnKnown).toBe(false);
  });

  it('still knows of the turn when the projection has touched down by the hidden report', () => {
    const track = fly([0, 24, 31], { speed: 70, rate: 0.5 }).map((point, i) => ({ ...point, altitude: [180, 15, 0][i] }));
    expect(trial(track, FROM_TWO_REPORTS).turnKnown).toBe(true);
  });

  it('counts every aircraft it leaves out, by reason', () => {
    const parked = fly([0, 30]);
    parked[0] = { ...parked[0], altitude: 0 };
    const { trials, excluded } = holdOut(
      [flight(fly([0])), flight(parked), flight(fly([0, 90])), flight(fly([0, 30]))],
      FROM_ONE_REPORT,
    );
    expect(trials).toHaveLength(1);
    expect(excluded).toEqual({ reports: 1, onGround: 1, gap: 1, notShown: 0 });
  });

  it('scores an aircraft that landed by the hidden report, rather than choosing by the outcome', () => {
    const landed = fly([0, 30]);
    landed[1] = { ...landed[1], altitude: 0 };
    expect(holdOut([flight(landed)], FROM_ONE_REPORT).trials).toHaveLength(1);
  });
});

describe('score', () => {
  it('gives one row per group and method, with errors in metres', () => {
    const { trials } = holdOut([flight(fly([0, 30])), flight(fly([0, 30], { altitude: 400, speed: 70 }))], FROM_ONE_REPORT);
    const rows = score(trials, ['model', 'heldStill']);
    expect(rows.find(({ group, method }) => group === 'all' && method === 'heldStill')).toMatchObject({
      n: 2, medianM: 2100, p95M: 7200, within500m: 0, within1km: 0,
    });
    expect(rows.find(({ group, method }) => group === 'below 3,000 m' && method === 'model')?.n).toBe(1);
    expect(rows.some(({ group }) => group === '3,000 to 7,600 m')).toBe(false);
  });

  it('splits by the turn between first and last report', () => {
    const turning = fly([0, 30], { rate: 0.5 });
    expect(headingDelta(turning[0].heading!, turning[1].heading!)).toBeGreaterThan(5);
    const groups = score(holdOut([flight(turning)], FROM_ONE_REPORT).trials, ['model']).map(({ group }) => group);
    expect(groups).toEqual(['all', '7,600 m and above', 'heading changed by 5° or more']);
  });
});

describe('recordingQuality', () => {
  it('counts what a reader of the recording should know about', () => {
    const jump = fly([0, 30]);
    jump[1] = { ...jump[1], longitude: jump[1].longitude + 1, speed: 400 };
    const early = fly([0]).map((point) => ({ ...point, timestamp: point.timestamp - SILENCE_LIMIT_S }));
    expect(recordingQuality([flight(fly([0, 30])), flight(jump), flight(early)])).toEqual({
      aircraft: 3, reports: 5, singleReport: 1, silentAtEnd: 1,
      segments: 2, implausibleSegments: 1, aircraftWithImplausibleSegments: 1, implausibleReportedSpeeds: 1,
    });
  });
});
