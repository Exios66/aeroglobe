import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilterPanel } from '../../src/components/filters/FilterPanel';
import type { AirlineRow } from '../../src/services/staticData';
import { useCatalogStore, useFilterStore, useFlightStore, useUiStore } from '../../src/store';
import * as filterStore from '../../src/store/filterStore';
import type { AircraftState } from '../../src/types/flight';

function aircraft(icao24: string, callsign: string, partial: Partial<AircraftState> = {}): AircraftState {
  return {
    icao24, callsign, originCountry: '', longitude: -73.7, latitude: 40.6, baroAltitude: 10_668,
    velocity: 240, trueTrack: 82, onGround: false, lastContact: 1, ...partial,
  };
}

const london = { longitude: -0.45, latitude: 51.47 };

describe('FilterPanel', () => {
  beforeEach(() => {
    useUiStore.setState({ drawer: 'filters' });
    useCatalogStore.setState({ airlines: new Map<string, AirlineRow>([['DAL', ['DAL', 'DL', 'Delta Air Lines', 'DELTA']]]) });
  });
  afterEach(() => {
    cleanup();
    act(() => {
      useFlightStore.setState({ flights: new Map(), fleet: null, selectedFlightId: null });
      useCatalogStore.setState({ airlines: new Map() });
      useUiStore.setState({ drawer: null, playbackTime: null, timeWindow: null });
      useFilterStore.getState().resetFilters();
    });
  });

  it('ranks operators by aircraft, names the known ones, and ignores registrations and junk', () => {
    useFlightStore.getState().setFlights([
      aircraft('a1', 'DAL2'), aircraft('a2', 'DAL3'), aircraft('a3', 'UAL1'), aircraft('a4', 'N9ML'), aircraft('a5', '000'),
    ]);
    render(<FilterPanel />);
    const rows = within(screen.getByRole('region', { name: 'Operator' })).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual(['Delta Air LinesDAL2', 'UAL1']);
    expect(screen.getByText(/2 aircraft have no airline callsign/)).toBeInTheDocument();
  });

  it('refreshes its options when a poll replaces the flights', () => {
    useFlightStore.getState().setFlights([aircraft('a1', 'UAL1')]);
    render(<FilterPanel />);
    expect(screen.getByRole('button', { name: /UAL/ })).toBeInTheDocument();
    act(() => useFlightStore.getState().setFlights([aircraft('a1', 'DAL2')]));
    expect(screen.queryByRole('button', { name: /UAL/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delta/ })).toBeInTheDocument();
  });

  it('keeps other values countable inside a group while the groups narrow each other', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights([aircraft('a1', 'DAL2'), aircraft('a2', 'DAL3', london), aircraft('a3', 'UAL1', london)]);
    render(<FilterPanel />);
    await user.click(screen.getByRole('button', { name: /^Europe/ }));
    expect(screen.getByText('2 of 3 aircraft shown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^North America/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /Delta/ })).toHaveTextContent(/1$/);
    expect(screen.getByRole('button', { name: /^Asia/ })).toBeDisabled();
  });

  it('summarises active filters and removes them one by one or all at once', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights([aircraft('a1', 'DAL2'), aircraft('a2', 'UAL1', { baroAltitude: 3000 })]);
    render(<FilterPanel />);
    fireEvent.change(screen.getByRole('slider', { name: 'Minimum altitude' }), { target: { value: '20000' } });
    act(() => useFilterStore.getState().setFilter({ airlines: ['DAL'], searchQuery: 'DAL' }));
    await user.click(screen.getByRole('button', { name: 'Remove filter: Delta Air Lines' }));
    expect(useFilterStore.getState().airlines).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Remove filter: Above 20,000 ft' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.getByText('All 2 aircraft shown')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove filter/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
  });

  it('never lets the altitude thumbs cross', () => {
    useFlightStore.getState().setFlights([aircraft('a1', 'DAL2')]);
    render(<FilterPanel />);
    const low = screen.getByRole('slider', { name: 'Minimum altitude' });
    const high = screen.getByRole('slider', { name: 'Maximum altitude' });
    fireEvent.change(high, { target: { value: '10000' } });
    fireEvent.change(low, { target: { value: '30000' } });
    expect(useFilterStore.getState().altitudeRange).toEqual([10_000, 10_000]);
    expect(low).toHaveAttribute('aria-valuetext', '10,000 ft');
  });

  it('finds an operator outside the largest twelve', async () => {
    const user = userEvent.setup();
    const codes = Array.from({ length: 14 }, (_, i) => `AA${String.fromCharCode(65 + i)}`);
    useFlightStore.getState().setFlights([
      ...codes.flatMap((code, i) => [aircraft(`x${i}`, `${code}1`), aircraft(`y${i}`, `${code}2`)]),
      aircraft('z', 'DAL9'),
    ]);
    render(<FilterPanel />);
    expect(screen.queryByRole('button', { name: /Delta/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Find an operator' }), 'delta');
    await user.click(screen.getByRole('button', { name: /Delta/ }));
    expect(useFilterStore.getState().airlines).toEqual(['DAL']);
  });

  it('offers type and status only when the data has them', () => {
    useFlightStore.getState().setFlights([aircraft('a1', 'DAL2')]);
    render(<FilterPanel />);
    expect(screen.queryByRole('region', { name: 'Aircraft type' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Status' })).not.toBeInTheDocument();
  });

  it('counts nothing while it is closed, and is up to date when it opens', () => {
    const { trafficView } = filterStore;
    const counted = vi.fn();
    const spy = vi.spyOn(filterStore, 'trafficView').mockImplementation((...args) => {
      const view = trafficView(...args);
      // Copied by descriptor: spreading the view would read the counts, and so work them out, right here.
      const descriptors = Object.getOwnPropertyDescriptors(view);
      const count = descriptors.counts.get;
      if (!count) throw new Error('The counts are no longer worked out on demand.');
      descriptors.counts.get = () => {
        counted();
        return count.call(view);
      };
      return Object.defineProperties({}, descriptors) as typeof view;
    });
    try {
      useUiStore.setState({ drawer: null });
      useFlightStore.getState().setFlights([aircraft('a1', 'UAL1')]);
      render(<FilterPanel />);
      act(() => useFlightStore.getState().setFlights([aircraft('a1', 'DAL2'), aircraft('a2', 'DAL3')]));
      expect(counted).not.toHaveBeenCalled();
      expect(screen.getByText('All 2 aircraft shown')).toBeInTheDocument();
      act(() => useUiStore.setState({ drawer: 'filters' }));
      expect(screen.getByRole('button', { name: /Delta/ })).toHaveTextContent(/2$/);
      // The last numbers stay in place while the drawer slides away.
      act(() => useUiStore.setState({ drawer: null }));
      expect(screen.getByText('Delta Air Lines')).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it('says why few aircraft climb or descend once the clock is well past the recording', () => {
    useFlightStore.getState().setFlights([aircraft('a1', 'DAL2')]);
    const end = 1_700_000_000_000;
    useUiStore.setState({ timeWindow: { start: end - 30_000, recordedEnd: end, end: end + 3_600_000 }, playbackTime: new Date(end + 60_000) });
    render(<FilterPanel />);
    expect(screen.queryByText(/level off/)).not.toBeInTheDocument();
    act(() => useUiStore.setState({ playbackTime: new Date(end + 6 * 60_000) }));
    expect(within(screen.getByRole('region', { name: 'Flight phase' })).getByText(/Projected aircraft level off/)).toBeInTheDocument();
  });
});
