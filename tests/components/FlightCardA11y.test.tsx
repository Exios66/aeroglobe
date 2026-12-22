import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FlightCard } from '../../src/components/flight/FlightCard';
import { useFlightStore, useUiStore } from '../../src/store';

const states = ['DAL214', 'UAL9'].map((callsign, index) => ({
  icao24: `abc12${index}`, callsign, originCountry: 'United States', longitude: -73.7, latitude: 40.6,
  baroAltitude: 10_668, velocity: 240, trueTrack: 82, onGround: false, lastContact: 1,
}));
const select = (index: number) => act(() => useFlightStore.getState().selectFlight(states[index].icao24));

function renderPage() {
  useFlightStore.getState().setFlights(states);
  render(<><button type="button">Row</button><FlightCard /></>);
}

describe('FlightCard accessibility', () => {
  afterEach(() => {
    cleanup();
    act(() => useFlightStore.setState({ flights: new Map(), fleet: null, selectedFlightId: null }));
    useUiStore.setState({ playbackTime: null });
  });

  it('takes focus when a flight is chosen and gives it back on Escape', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = screen.getByRole('button', { name: 'Row' });
    row.focus();
    select(0);
    expect(screen.getByRole('dialog', { name: 'Flight DAL214' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close flight' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
    expect(row).toHaveFocus();
  });

  it('renames itself and keeps focus when another flight is chosen', () => {
    renderPage();
    select(0);
    select(1);
    expect(screen.getByRole('dialog', { name: 'Flight UAL9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close flight' })).toHaveFocus();
  });
});
