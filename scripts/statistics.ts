import { mulberry32 } from '../pipeline/random';

const ascending = (values: readonly number[]) => Float64Array.from(values).sort();

/** Index, in ascending order, of the smallest value with at least a share `p` of all `n` at or below it. */
const rankOf = (p: number, n: number) => Math.max(0, Math.ceil(p * n) - 1);

/** Nearest-rank quantile: always one of the values, so a reported percentile is an error some aircraft had. */
export function quantile(values: readonly number[], p: number): number {
  return ascending(values)[rankOf(p, values.length)] ?? NaN;
}

/** Share of the values at or below a limit. */
export function shareWithin(values: readonly number[], limit: number): number {
  return values.filter((value) => value <= limit).length / values.length;
}

export const BOOTSTRAP = { seed: 1, resamples: 1000, confidence: 0.95 };

/**
 * Percentile bootstrap interval of the median: draw as many values again with replacement, take the
 * median, repeat, and report the middle 95% of those medians. Errors here are far from normal, with a
 * long tail of aircraft that turned, and this assumes nothing about their shape.
 *
 * Each resample draws ranks rather than values and counts them, so its median is found by walking up
 * the sorted values once instead of sorting again.
 */
export function medianInterval(
  values: readonly number[],
  { seed = BOOTSTRAP.seed, resamples = BOOTSTRAP.resamples, confidence = BOOTSTRAP.confidence } = {},
): [low: number, high: number] {
  const n = values.length;
  const sorted = ascending(values);
  const random = mulberry32(seed);
  const drawn = new Uint32Array(n);
  const wanted = rankOf(0.5, n) + 1;
  const medians: number[] = [];
  for (let resample = 0; resample < resamples; resample++) {
    drawn.fill(0);
    for (let i = 0; i < n; i++) drawn[Math.floor(random() * n)]++;
    let rank = 0;
    for (let seen = drawn[0]; seen < wanted; seen += drawn[rank]) rank++;
    medians.push(sorted[rank]);
  }
  const tail = (1 - confidence) / 2;
  return [quantile(medians, tail), quantile(medians, 1 - tail)];
}
