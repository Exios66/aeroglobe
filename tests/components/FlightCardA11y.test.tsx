import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlightCard } from '../../src/components/flight/FlightCard';
import { useShortcuts } from '../../src/hooks/useShortcuts';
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
    act(() => useUiStore.setState({ playbackTime: null, playbackPlaying: false, timeWindow: null, globeFailed: false }));
  });

  it('takes focus when a flight is chosen and gives it back on Escape', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = screen.getByRole('button', { name: 'Row' });
    row.focus();
    select(0);
    expect(screen.getByRole('dialog', { name: 'Flight DAL214' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'DAL214' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
    expect(row).toHaveFocus();
  });

  it.each([[true, 'globe'], [false, 'search']])('on closing, with a touch screen %s, moves focus from a text field to the %s', (touch, target) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: touch && query === '(pointer: coarse)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    useFlightStore.getState().setFlights(states);
    render(<><input aria-label="search" /><div role="application" aria-label="globe" tabIndex={0} /><FlightCard /></>);
    screen.getByLabelText('search').focus();
    select(0);
    act(() => useFlightStore.getState().selectFlight(null));
    expect(screen.getByLabelText(target)).toHaveFocus();
    vi.unstubAllGlobals();
  });

  it('keeps the flight on Escape while a drawer covers the card', async () => {
    useFlightStore.getState().setFlights(states);
    const page = (cardShown: boolean) => <div className="shell" data-card={cardShown || undefined}><FlightCard /></div>;
    const { rerender } = render(page(false));
    select(0);
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    await userEvent.keyboard('{Escape}');
    expect(useFlightStore.getState().selectedFlightId).toBe(states[0].icao24);
    rerender(page(true));
    await userEvent.keyboard('{Escape}');
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
  });

  it('renames itself and keeps focus when another flight is chosen', () => {
    renderPage();
    select(0);
    select(1);
    expect(screen.getByRole('dialog', { name: 'Flight UAL9' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'UAL9' })).toHaveFocus();
  });

  it('leaves the space bar to playback after a flight is chosen', async () => {
    useUiStore.setState({ timeWindow: { start: 0, recordedEnd: 1000, end: 1000 }, playbackTime: new Date(0), playbackPlaying: false });
    renderHook(() => useShortcuts());
    renderPage();
    select(0);
    await userEvent.keyboard(' ');
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    expect(useFlightStore.getState().selectedFlightId).toBe(states[0].icao24);
  });

  it('offers no camera without a globe', () => {
    renderPage();
    select(0);
    expect(screen.getByRole('group', { name: 'Camera' })).toBeInTheDocument();
    act(() => useUiStore.setState({ globeFailed: true }));
    expect(screen.queryByRole('group', { name: 'Camera' })).toBeNull();
  });

  it('says so when a flight cannot be drawn, and recovers with the next one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage();
    act(() => useFlightStore.setState({ flights: new Map([
      ['bad', { ...states[0], icao24: 'bad', track: {} } as unknown as (typeof states)[0]], [states[1].icao24, states[1]],
    ]) }));
    act(() => useFlightStore.getState().selectFlight('bad'));
    expect(screen.getByRole('alert')).toHaveTextContent('This flight could not be shown.');
    select(1);
    expect(screen.getByRole('dialog', { name: 'Flight UAL9' })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
