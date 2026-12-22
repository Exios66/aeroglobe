import { describe, expect, it } from 'vitest';
import { guessTier, initialGovernor, stepGovernor, type GovernorState, type QualityTier } from '../../src/globe/quality';

/** Feeds half-second windows of a steady or tier-dependent frame rate. */
function run(state: GovernorState, seconds: number, fps: number | ((tier: QualityTier) => number)): GovernorState {
  let next = state;
  for (let t = 0; t < seconds; t += 0.5) next = stepGovernor(next, typeof fps === 'number' ? fps : fps(next.tier), 0.5);
  return next;
}

describe('stepGovernor', () => {
  it('ignores a short stutter and frames that are still settling', () => {
    expect(run(initialGovernor('high'), 2, 5).tier).toBe('high');
    const settled = run(initialGovernor('high'), 5, 60);
    expect(run(run(settled, 1.5, 12), 10, 60).tier).toBe('high');
  });

  it('steps down one tier at a time while slowness lasts and each step helps', () => {
    const fps = (tier: QualityTier) => ({ high: 12, balanced: 24, low: 60 })[tier];
    expect(run(initialGovernor('high'), 5, fps).tier).toBe('balanced');
    expect(run(initialGovernor('high'), 12, fps).tier).toBe('low');
  });

  it('stops stepping down when a step made no difference', () => {
    const state = run(initialGovernor('high'), 60, 30);
    expect(state.tier).toBe('balanced');
    expect(state.held).toBe(true);
  });

  it('steps up only after long headroom', () => {
    expect(run(initialGovernor('balanced'), 15, 60).tier).toBe('balanced');
    expect(run(initialGovernor('balanced'), 30, 60).tier).toBe('high');
  });

  it('never oscillates: a tier that failed is not tried again', () => {
    const fps = (tier: QualityTier) => ({ high: 25, balanced: 60, low: 60 })[tier];
    let state = initialGovernor('balanced');
    let changes = 0;
    for (let i = 0; i < 1200; i++) {
      const next = stepGovernor(state, fps(state.tier), 0.5);
      if (next.tier !== state.tier) changes += 1;
      state = next;
    }
    expect(state.tier).toBe('balanced');
    expect(changes).toBe(2);
  });
});

describe('guessTier', () => {
  const desktop = { renderer: 'ANGLE (NVIDIA GeForce RTX 3060)', cores: 12, memoryGb: 8, touch: false };

  it('starts high on a desktop, balanced on a phone, low without a real GPU', () => {
    expect(guessTier(desktop)).toBe('high');
    expect(guessTier({ ...desktop, touch: true })).toBe('balanced');
    expect(guessTier({ ...desktop, renderer: 'Google SwiftShader' })).toBe('low');
    expect(guessTier({ ...desktop, cores: 2 })).toBe('low');
  });
});
