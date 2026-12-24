// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '../../pipeline/types';
import { cutAt, HORIZONS_MIN, scoreHorizons } from '../../scripts/evaluation';
import { advance, fromNormal, toNormal } from '../../src/sim/geodesy';

const CUT = 10_000;

/** A report every ten seconds from half an hour before the cut, along a great circle at 480 kt. */
function fly(untilS: number, change: (point: TrackPoint) => TrackPoint | null = (point) => point) {
  const points: TrackPoint[] = [];
  let normal = toNormal(10, 50);
  let heading = 70;
  for (let t = CUT - 1800; t <= CUT + untilS; t += 10) {
    const [lon, lat] = fromNormal(...normal);
    const point = change({ t, lat, lon, altFt: 36_000, ground: false, gsKt: 480, trk: heading, cs: 'TEST1' });
    if (point) points.push(point);
    ({ normal, heading } = advance(normal, heading, 480 * 0.514444 * 10));
  }
  return { id: 'abc123', points };
}

describe('cutAt', () => {
  it('scores a straight flight as nearly exact for an hour, and as the distance flown when held still', () => {
    const trial = cutAt(fly(3700), CUT)!;
    expect(trial.cruising).toBe(true);
    trial.outcomes.forEach((outcome, i) => {
      if (typeof outcome === 'string') throw new Error(outcome);
      expect(outcome.model).toBeLessThan(100);
      expect(outcome.constantVelocity).toBeLessThan(100);
      expect(outcome.heldStill / (HORIZONS_MIN[i]! * 60 * 480 * 0.514444)).toBeCloseTo(1, 2);
    });
  });

  it('hides everything after the cut from the model', () => {
    const moved = cutAt(fly(3700, (point) => (point.t > CUT ? { ...point, lat: point.lat + 1, trk: 200, gsKt: 100 } : point)), CUT)!;
    for (const outcome of moved.outcomes) expect(outcome).toHaveProperty('model', expect.closeTo(111_195, -3));
  });

  it('takes only aircraft that were flying and heard at the cut', () => {
    expect(cutAt(fly(3700, (point) => ({ ...point, ground: true, altFt: null })), CUT)).toBeNull();
    expect(cutAt(fly(3700, (point) => ({ ...point, gsKt: 40 })), CUT)).toBeNull();
    expect(cutAt(fly(3700, (point) => (point.t > CUT - 60 && point.t <= CUT ? null : point)), CUT)).toBeNull();
    expect(cutAt({ id: 'abc123', points: [] }, CUT)).toBeNull();
  });

  it('counts an aircraft the app expected to land apart, and does not score it', () => {
    const levelledOff = fly(3700, (point) => (
      point.t <= CUT ? { ...point, altFt: 900 + Math.round((CUT - point.t) / 10) * 100, gsKt: 140 } : { ...point, altFt: 900, gsKt: 140 }
    ));
    const trial = cutAt(levelledOff, CUT)!;
    expect(trial.outcomes.at(-1)).toBe('notShown');
    expect(scoreHorizons([trial]).at(-1)).toMatchObject({ notShown: 1, landed: 0, rows: [] });
  });

  it('tells a landing from silence, and leaves both out of the errors', () => {
    const landed = cutAt(fly(3700, (point) => (point.t > CUT + 1000 ? { ...point, ground: true, altFt: null } : point)), CUT)!;
    expect(landed.outcomes.slice(4)).toEqual(['landed', 'landed']);
    const silent = cutAt(fly(3700, (point) => (point.t > CUT + 200 && point.t < CUT + 1000 ? null : point)), CUT)!;
    expect(silent.outcomes[2]).toBe('notHeard');
    expect(silent.outcomes[4]).toHaveProperty('model');
    const [, first, , , half] = scoreHorizons([landed, silent]);
    expect(first).toMatchObject({ minutes: 1, landed: 0, notHeard: 0, rows: [{ group: 'all', method: 'model', n: 2 }, {}, {}, { group: 'cruising', n: 2 }, {}, {}] });
    expect(half).toMatchObject({ minutes: 30, landed: 1, notHeard: 0, rows: [{ n: 1 }, {}, {}, {}, {}, {}] });
  });
});
