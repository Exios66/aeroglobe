import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../../src/store/uiStore';

const initial = useUiStore.getInitialState();

describe('uiStore', () => {
  beforeEach(() => useUiStore.setState(initial, true));

  it('starts with the globe clear and the opening title showing', () => {
    expect(useUiStore.getState().drawer).toBeNull();
    expect(useUiStore.getState().introOpen).toBe(true);
  });

  it('keeps one drawer open at a time and closes it when asked again', () => {
    const { toggleDrawer } = useUiStore.getState();
    toggleDrawer('traffic');
    expect(useUiStore.getState().drawer).toBe('traffic');
    toggleDrawer('display');
    expect(useUiStore.getState().drawer).toBe('display');
    toggleDrawer('display');
    expect(useUiStore.getState().drawer).toBeNull();
  });

  it('clears the globe when the tour starts and leaves the panels alone when it ends', () => {
    useUiStore.getState().setDrawer('filters');
    useUiStore.getState().setTourStep(0);
    expect(useUiStore.getState()).toMatchObject({ tourStep: 0, introOpen: false, drawer: null });
    useUiStore.getState().setDrawer('traffic');
    useUiStore.getState().setTourStep(null);
    expect(useUiStore.getState()).toMatchObject({ tourStep: null, drawer: 'traffic' });
  });

  it('issues a new seek even for the same instant', () => {
    useUiStore.getState().seek(5000);
    const first = useUiStore.getState().seekRequest;
    useUiStore.getState().seek(5000);
    expect(useUiStore.getState().seekRequest).not.toBe(first);
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(5000);
  });

  it('cannot play without a globe', () => {
    useUiStore.setState({ playbackPlaying: true, tourStep: 2 });
    useUiStore.getState().setGlobeFailed();
    expect(useUiStore.getState()).toMatchObject({ playbackPlaying: false, introOpen: false, tourStep: null });
    useUiStore.getState().setPlaybackPlaying(true);
    expect(useUiStore.getState().playbackPlaying).toBe(false);
  });

  it('stops the clock, and leaves it where it is, when another day is chosen', () => {
    useUiStore.setState({ playbackTime: new Date(1), playbackPlaying: true, selectedHour: 3 });
    useUiStore.getState().setSelectedDataDay('2026-10-12');
    expect(useUiStore.getState()).toMatchObject({ playbackTime: new Date(1), playbackPlaying: false, selectedHour: null });
  });
});
