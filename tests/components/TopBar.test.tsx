import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describePicture, sourceKind } from '../../src/components/layout/describePicture';
import { FeedValue, type Feed } from '../../src/components/layout/feed';
import { TopBar } from '../../src/components/layout/TopBar';
import { useMissingDay } from '../../src/hooks/useShareLink';
import { useFilterStore, useFlightStore, useUiStore } from '../../src/store';
import type { Flight } from '../../src/types/flight';

vi.mock('../../src/components/search/SearchBar', () => ({ SearchBar: () => <input aria-label="Search" /> }));

const END = Date.UTC(2026, 10, 8, 18, 58, 33);
const RANGE = { start: END - 30_000, recordedEnd: END, end: END + 3_600_000 };

const aircraft = (icao24: string, baroAltitude = 10_000): Flight => ({
  icao24, callsign: 'DAL1', originCountry: '', longitude: 0, latitude: 0, baroAltitude, velocity: 200, trueTrack: 0,
  onGround: false, lastContact: END / 1000,
});

function show(feed: Partial<Feed> = {}) {
  const value: Feed = { source: 'snapshot', stale: false, isLoading: false, error: null, retry: vi.fn(), ...feed };
  return { ...render(<FeedValue value={value}><TopBar /></FeedValue>), feed: value };
}

beforeEach(() => {
  useFilterStore.getState().resetFilters();
  useFlightStore.getState().setFlights([aircraft('aaaaaa'), aircraft('bbbbbb', 1_000)]);
  useUiStore.setState({ timeWindow: RANGE, playbackTime: new Date(END) });
});
afterEach(cleanup);

describe('status line', () => {
  it('says how many aircraft, who recorded them and when', () => {
    show();
    expect(screen.getByText('2 aircraft, recorded by OpenSky on 8 Nov 2026 at 18:58 UTC')).toBeInTheDocument();
    expect(screen.queryByText(/Projected/)).toBeNull();
  });

  it('marks time past the recording as projected, keeping the recording time', () => {
    useUiStore.setState({ playbackTime: new Date(END + 12 * 60_000) });
    show();
    expect(screen.getByText(/at 18:58 UTC/)).toBeInTheDocument();
    expect(screen.getByText('Projected 12 min past the recording')).toHaveClass('text-projected');
  });

  it('counts what the filters let through', () => {
    useFilterStore.getState().setFilter({ altitudeRange: [20_000, 45_000] });
    show();
    expect(screen.getByText(/^1 of 2 aircraft, /)).toBeInTheDocument();
  });

  it('reports a failed load and offers a retry', () => {
    useFlightStore.getState().setFlights([]);
    const { feed } = show({ error: 'catalog.json request failed with status 404' });
    expect(screen.getByRole('alert')).toHaveTextContent('Aircraft data did not load: catalog.json request failed with status 404');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(feed.retry).toHaveBeenCalled();
  });

  it('says when a shared link points to a day that is gone', () => {
    useMissingDay.setState({ day: '2026-10-01' });
    show();
    expect(screen.getByText('The link was to 1 Oct 2026, which is no longer available')).toBeInTheDocument();
    useMissingDay.setState({ day: null });
  });

  it('says that it is loading', () => {
    useFlightStore.getState().setFlights([]);
    show({ isLoading: true, source: null });
    expect(screen.getByRole('status')).toHaveTextContent('Loading aircraft positions');
  });
});

describe('describePicture', () => {
  const base = { stale: false, shown: 5, total: 5, time: END, range: RANGE, clock: 'utc', now: END + 20_000 } as const;

  it.each([
    ['opensky', '5 aircraft, live from OpenSky'],
    ['snapshot', '5 aircraft, recorded by OpenSky on 8 Nov 2026 at 18:58 UTC'],
    ['adsblol', '5 aircraft, recorded by adsb.lol on 8 Nov 2026 at 18:58 UTC'],
    ['fixtures', '5 aircraft in a simulated sample day, 8 Nov 2026 at 18:58 UTC'],
    ['simulated', '5 aircraft in a simulated sample day, 8 Nov 2026 at 18:58 UTC'],
    ['unrecognised', '5 aircraft, source not stated, 8 Nov 2026 at 18:58 UTC'],
  ])('describes source %s', (source, text) => {
    expect(describePicture({ ...base, source }).text).toBe(text);
  });

  it('calls nothing live but fresh data from the live API', () => {
    expect(sourceKind('opensky', false, END, END + 20_000)).toBe('live');
    expect(sourceKind('opensky', true, END, END + 20_000)).toBe('recording');
    expect(sourceKind('opensky', false, END, END + 3_600_000)).toBe('recording');
    for (const source of ['snapshot', 'adsblol', 'fixtures', 'static', null]) {
      expect(sourceKind(source, false, END, END)).not.toBe('live');
    }
  });

  it('names hours whose file could not be loaded', () => {
    const { text, note } = describePicture({ ...base, source: 'snapshot; hour 3, 14 unavailable' });
    expect(text).toContain('recorded by OpenSky');
    expect(note).toBe('Not available: 03:00, 14:00 UTC');
  });
});
