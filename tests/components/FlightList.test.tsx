import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FlightList } from '../../src/components/flight/FlightList';
import { useFilterStore } from '../../src/store/filterStore';
import { useFlightStore } from '../../src/store/flightStore';
import { useUiStore } from '../../src/store/uiStore';
import type { AircraftState } from '../../src/types/flight';

function aircraft(index: number): AircraftState {
  return {
    icao24: index.toString(16).padStart(6, '0'),
    callsign: index === 249 ? 'UNIQUEJET' : `UAL${index.toString().padStart(4, '0')}`,
    originCountry: 'United States',
    longitude: -100,
    latitude: 40,
    baroAltitude: 10_000 - index,
    velocity: 240,
    trueTrack: 90,
    onGround: false,
    lastContact: 1,
  };
}

const rows = () => document.querySelectorAll('li button');

describe('FlightList', () => {
  beforeEach(() => useUiStore.setState({ drawer: 'traffic' }));
  afterEach(() => {
    cleanup();
    useFlightStore.setState({ flights: new Map(), selectedFlightId: null, lastUpdated: null });
    useFilterStore.getState().resetFilters();
    useUiStore.setState({ drawer: null });
  });

  it('keeps rows bounded while paging through the full traffic set and selecting a later flight', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights(Array.from({ length: 250 }, (_, index) => aircraft(index)));
    render(<FlightList />);

    expect(screen.getByText('250 aircraft')).toBeInTheDocument();
    expect(screen.getByText('UAL0000')).toBeInTheDocument();
    expect(screen.queryByText('UAL0100')).not.toBeInTheDocument();
    expect(rows()).toHaveLength(100);
    expect(screen.getByLabelText('Previous flights')).toHaveAttribute('aria-disabled', 'true');

    await user.click(screen.getByLabelText('Next flights'));
    expect(screen.getByText('101–200 of 250')).toBeInTheDocument();
    expect(screen.queryByText('UAL0000')).not.toBeInTheDocument();
    await user.click(screen.getByText('UAL0100'));
    expect(useFlightStore.getState().selectedFlightId).toBe(aircraft(100).icao24);

    await user.click(screen.getByLabelText('Next flights'));
    expect(screen.getByText('201–250 of 250')).toBeInTheDocument();
    expect(rows()).toHaveLength(50);
    expect(screen.getByLabelText('Next flights')).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps the keyboard where it was when a page button reaches the end, and ignores another press', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights(Array.from({ length: 150 }, (_, index) => aircraft(index)));
    render(<FlightList />);
    const next = screen.getByLabelText('Next flights');
    next.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('101–150 of 150')).toBeInTheDocument();
    expect(next).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('101–150 of 150')).toBeInTheDocument();
  });

  it('moves the keyboard to the drawer heading when clearing the filters removes the button', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights([aircraft(1)]);
    useFilterStore.getState().setFilter({ searchQuery: 'NOSUCHFLIGHT' });
    render(<FlightList />);
    screen.getByRole('button', { name: 'Clear all filters' }).focus();
    await user.keyboard('{Enter}');
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Traffic' })).toHaveFocus();
  });

  it('searches flights beyond the current page and returns filters to their first page', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights(Array.from({ length: 250 }, (_, index) => aircraft(index)));
    render(<FlightList />);
    await user.click(screen.getByLabelText('Next flights'));

    act(() => useFilterStore.getState().setFilter({ searchQuery: 'UNIQUEJET' }));
    expect(screen.getByText('1 of 250 aircraft')).toBeInTheDocument();
    expect(screen.getByText('UNIQUEJET')).toBeInTheDocument();
    expect(screen.queryByLabelText('Next flights')).not.toBeInTheDocument();

    act(() => useFilterStore.getState().setFilter({ searchQuery: 'UAL00' }));
    expect(screen.getByText('UAL0000')).toBeInTheDocument();
    expect(rows()).toHaveLength(100);

    act(() => useFilterStore.getState().resetFilters());
    expect(screen.getByText('1–100 of 250')).toBeInTheDocument();
    expect(screen.getByLabelText('Previous flights')).toHaveAttribute('aria-disabled', 'true');
  });

  it('sorts by altitude, speed or callsign and puts faulty altitudes last', async () => {
    const user = userEvent.setup();
    useFlightStore.getState().setFlights([
      { ...aircraft(1), callsign: 'BBB1', baroAltitude: 37_860, velocity: 200 },
      { ...aircraft(2), callsign: 'CCC1', baroAltitude: 11_000, velocity: 100 },
      { ...aircraft(3), callsign: 'AAA1', baroAltitude: 3000, velocity: 300 },
    ]);
    render(<FlightList />);
    const order = () => [...rows()].map((row) => row.textContent?.slice(0, 4));
    expect(order()).toEqual(['CCC1', 'AAA1', 'BBB1']);
    await user.click(screen.getByRole('radio', { name: 'Speed' }));
    expect(order()).toEqual(['AAA1', 'BBB1', 'CCC1']);
    await user.click(screen.getByRole('radio', { name: 'Callsign' }));
    expect(order()).toEqual(['AAA1', 'BBB1', 'CCC1']);
  });

  it('marks the selected flight and describes unknown ones without inventing anything', () => {
    useFlightStore.getState().setFlights([
      { ...aircraft(1), callsign: null, originCountry: '' },
      { ...aircraft(2), callsign: 'N1', originCountry: '', longitude: -35, latitude: 30 },
    ]);
    useFlightStore.getState().selectFlight('000001');
    render(<FlightList />);
    const [first, second] = rows();
    expect(first).toHaveAttribute('aria-current', 'true');
    expect(first).toHaveTextContent('Over North America');
    expect(second).toHaveTextContent('Over open ocean');
    expect(document.body.textContent).not.toMatch(/undefined|null|NaN/);
  });

  describe('while the clock runs', () => {
    const END = Date.UTC(2026, 10, 8, 18, 58);
    const at = (ms: number) => act(() => useUiStore.getState().seek(ms));
    /** Two aircraft that swap places in the altitude order as time passes. */
    const crossing = (index: number, from: number, to: number) => ({
      ...aircraft(index),
      track: [
        { longitude: 0, latitude: 0, altitude: from, timestamp: END / 1000 - 600 },
        { longitude: 1, latitude: 0, altitude: to, timestamp: END / 1000 },
      ],
    });
    beforeEach(() => {
      useUiStore.setState({ timeWindow: { start: END - 600_000, recordedEnd: END, end: END + 3_600_000 } });
      useFlightStore.getState().setFlights([crossing(1, 1000, 9000), crossing(2, 8000, 2000)]);
    });
    afterEach(() => act(() => useUiStore.setState({ timeWindow: null, playbackTime: null, seekRequest: null })));
    const order = () => [...rows()].map((row) => row.textContent?.slice(0, 7));

    it('lists aircraft as they are then, and says when and whether that is projected', () => {
      at(END - 600_000);
      render(<FlightList />);
      expect(order()).toEqual(['UAL0002', 'UAL0001']);
      expect(screen.getByText('Each aircraft at 18:48 UTC')).toBeInTheDocument();
      at(END);
      expect(order()).toEqual(['UAL0001', 'UAL0002']);
      at(END + 60_000);
      expect(screen.getByText('Each aircraft at 18:59 UTC, projected')).toHaveClass('text-projected');
    });

    it('keeps the rows still under the pointer', () => {
      at(END - 600_000);
      render(<FlightList />);
      fireEvent.pointerEnter(screen.getByRole('list'));
      at(END);
      expect(order()).toEqual(['UAL0002', 'UAL0001']);
      expect(screen.getByText('Each aircraft at 18:48 UTC')).toBeInTheDocument();
      fireEvent.pointerLeave(screen.getByRole('list'));
      expect(order()).toEqual(['UAL0001', 'UAL0002']);
    });

    it('stays on the page being read', async () => {
      useFlightStore.getState().setFlights(Array.from({ length: 250 }, (_, index) => crossing(index, 1000 + index, 1000 + index)));
      at(END - 600_000);
      render(<FlightList />);
      await userEvent.click(screen.getByLabelText('Next flights'));
      at(END);
      expect(screen.getByText('101–200 of 250')).toBeInTheDocument();
    });
  });

  it('offers to clear the filters when nothing passes them', async () => {
    useFlightStore.getState().setFlights([aircraft(1)]);
    useFilterStore.getState().setFilter({ searchQuery: 'ZZZ' });
    render(<FlightList />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(rows()).toHaveLength(1);
  });
});
