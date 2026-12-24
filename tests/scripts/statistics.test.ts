// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../pipeline/random';
import { medianInterval, quantile, shareWithin } from '../../scripts/statistics';

describe('quantile', () => {
  it('returns the smallest value that has the wanted share at or below it', () => {
    const values = [50, 10, 40, 20, 30];
    expect(quantile(values, 0.5)).toBe(30);
    expect(quantile(values, 0.9)).toBe(50);
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2);
    expect(quantile([7], 0.95)).toBe(7);
  });

  it('leaves its input in order and does not sort numbers as text', () => {
    const values = [100, 9, 20];
    expect(quantile(values, 0.5)).toBe(20);
    expect(values).toEqual([100, 9, 20]);
  });

  it('has no answer without values', () => {
    expect(quantile([], 0.5)).toBeNaN();
  });
});

describe('shareWithin', () => {
  it('counts values up to and including the limit', () => {
    expect(shareWithin([100, 500, 501, 2000], 500)).toBe(0.5);
    expect(shareWithin([], 500)).toBeNaN();
  });
});

describe('medianInterval', () => {
  const random = mulberry32(5);
  /** Independent errors with a median of 100, spread like the ones measured. */
  const sample = (n: number) => Array.from({ length: n }, () => 100 * Math.exp(Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())));

  it('gives the same interval for the same seed', () => {
    const errors = sample(200);
    expect(medianInterval(errors, { seed: 1, resamples: 200 })).toEqual(medianInterval(errors, { seed: 1, resamples: 200 }));
  });

  it('spans the median and narrows with more aircraft', () => {
    const width = (errors: number[]) => {
      const [low, high] = medianInterval(errors);
      expect(low).toBeLessThanOrEqual(quantile(errors, 0.5));
      expect(high).toBeGreaterThanOrEqual(quantile(errors, 0.5));
      return high - low;
    };
    expect(width(sample(4000))).toBeLessThan(width(sample(100)) / 3);
  });

  it('covers the true median in about 95 of 100 samples', () => {
    let covered = 0;
    for (let i = 0; i < 400; i++) {
      const [low, high] = medianInterval(sample(101), { seed: i, resamples: 300 });
      if (low <= 100 && high >= 100) covered++;
    }
    expect(covered / 400).toBeGreaterThan(0.91);
    expect(covered / 400).toBeLessThan(0.98);
  });
});
