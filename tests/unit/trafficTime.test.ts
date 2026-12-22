import { beforeEach, describe, expect, it } from 'vitest';
import { useTrafficTime, useUiStore } from '../../src/store';

const T = Date.UTC(2026, 9, 12, 7, 30);
const time = () => useTrafficTime.getState().time;
const tick = (ms: number) => useUiStore.getState().setPlaybackTime(new Date(ms));

beforeEach(() => {
  useUiStore.setState(useUiStore.getInitialState(), true);
  useUiStore.getState().seek(T);
});

describe('traffic time', () => {
  it('moves on about once a second while playing, at any speed', () => {
    useUiStore.setState({ playbackPlaying: true, playbackSpeed: 60 });
    tick(T + 59_000);
    expect(time()).toBe(T);
    tick(T + 61_000);
    expect(time()).toBe(T + 61_000);
    useUiStore.setState({ playbackSpeed: 300 });
    tick(T + 300_000);
    expect(time()).toBe(T + 61_000);
    tick(T + 361_000);
    expect(time()).toBe(T + 361_000);
  });

  it('is exact when playback pauses and when a seek lands', () => {
    useUiStore.setState({ playbackPlaying: true, playbackSpeed: 60 });
    tick(T + 5_000);
    useUiStore.getState().setPlaybackPlaying(false);
    expect(time()).toBe(T + 5_000);
    useUiStore.getState().setPlaybackPlaying(true);
    useUiStore.getState().seek(T + 7_000);
    expect(time()).toBe(T + 7_000);
  });

  it('is the opening instant of a recording until the clock reports', () => {
    useUiStore.setState({ playbackTime: null, timeWindow: { start: T, recordedEnd: T + 30_000, end: T + 60_000 } });
    expect(time()).toBe(T + 30_000);
    useUiStore.setState({ timeWindow: null });
    expect(time()).toBeNull();
  });
});
