import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Intro, INTRO_SEEN_KEY, introCopy } from '../../src/components/intro/Intro';
import { FeedValue } from '../../src/components/layout/feed';
import { useFlightStore, useUiStore } from '../../src/store';
import type { Flight } from '../../src/types/flight';

const END = Date.UTC(2026, 10, 8, 18, 58, 33);
const initial = useUiStore.getState();
const aircraft = (icao24: string, onGround = false): Flight => ({
  icao24, callsign: null, originCountry: '', longitude: 0, latitude: 0, baroAltitude: 9_000, velocity: 200, trueTrack: 0,
  onGround, lastContact: END / 1000,
});

const show = () => render(
  <FeedValue value={{ source: 'snapshot', stale: false, isLoading: false, error: null, retry: () => undefined }}><Intro /></FeedValue>,
);

beforeEach(() => {
  window.sessionStorage.clear();
  useUiStore.setState({ ...initial, timeWindow: { start: END - 30_000, recordedEnd: END, end: END + 3_600_000 } }, true);
  useFlightStore.setState({ selectedFlightId: null });
  useFlightStore.getState().setFlights([aircraft('aaaaaa'), aircraft('bbbbbb'), aircraft('cccccc', true)]);
});
afterEach(cleanup);

describe('Intro', () => {
  it('counts only aircraft in the air, and says what is recorded and what is projected', () => {
    show();
    expect(screen.getByRole('heading')).toHaveTextContent('2 aircraft were in the sky at 18:58 UTC.');
    expect(screen.getByText(/OpenSky recorded their positions on 8 November 2026\. Motion from there on is projected/)).toBeInTheDocument();
  });

  it('starts the tour', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Take the tour' }));
    expect(useUiStore.getState().tourStep).toBe(0);
    expect(useUiStore.getState().introOpen).toBe(false);
  });

  it('stays away for the session once dismissed, and leaves the keyboard on the globe', () => {
    render(<div role="application" tabIndex={0} />);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Explore on your own' }));
    expect(screen.getByRole('application')).toHaveFocus();
    expect(useUiStore.getState().introOpen).toBe(false);
    expect(window.sessionStorage.getItem(INTRO_SEEN_KEY)).not.toBeNull();
    cleanup();
    useUiStore.setState({ introOpen: true });
    show();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(useUiStore.getState().introOpen).toBe(false);
  });

  it.each([
    ['a drawer opens', () => useUiStore.getState().setDrawer('traffic')],
    ['an aircraft is selected', () => useFlightStore.getState().selectFlight('aaaaaa')],
  ])('leaves when %s', (_name, action) => {
    show();
    act(action);
    expect(useUiStore.getState().introOpen).toBe(false);
  });

  it('waits for data', () => {
    useUiStore.setState({ timeWindow: null });
    show();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(window.sessionStorage.getItem(INTRO_SEEN_KEY)).toBeNull();
  });
});

describe('introCopy', () => {
  const sky = { airborne: 1, time: END };
  it('never presents simulated tracks as observed', () => {
    const { headline, support } = introCopy({ ...sky, airborne: 4 }, 'simulated', null, true, true, 'utc');
    expect(headline).toBe('4 aircraft in a simulated sky at 18:58 UTC.');
    expect(support).toContain('generated, not observed');
  });

  it('says "right now" only for live data', () => {
    expect(introCopy(sky, 'live', 'OpenSky', true, true, 'utc').headline).toBe('1 aircraft is in the sky right now.');
    expect(introCopy(sky, 'recording', 'OpenSky', true, true, 'utc').headline).toBe('1 aircraft was in the sky at 18:58 UTC.');
  });

  it('asks for the play button only while the day stands still', () => {
    expect(introCopy(sky, 'recording', 'adsb.lol', false, false, 'utc').support).toContain('Press play');
    expect(introCopy(sky, 'recording', 'adsb.lol', false, true, 'utc').support).toContain('is playing on from there');
  });

  it('does not mention projection when it is off', () => {
    expect(introCopy(sky, 'recording', 'adsb.lol', false, true, 'utc').support).not.toContain('projected');
  });
});
