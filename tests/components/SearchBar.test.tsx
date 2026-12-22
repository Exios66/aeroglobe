import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchBar } from '../../src/components/search/SearchBar';
import { useGlobeApi, type GlobeApi } from '../../src/globe/globeApi';
import { useShortcuts } from '../../src/hooks/useShortcuts';
import type { AirlineRow, AirportRow, FlightRecord } from '../../src/services/staticData';
import { useCatalogStore, useFilterStore, useFlightStore, useUiStore } from '../../src/store';

const airports = new Map<string, AirportRow>([
  ['KORD', ['KORD', 'ORD', "Chicago O'Hare", 'Chicago', 'US', 41.98, -87.9, 672, null]],
  ['KDEN', ['KDEN', 'DEN', 'Denver International', 'Denver', 'US', 39.86, -104.67, 5433, null]],
]);
const airlines = new Map<string, AirlineRow>([['UAL', ['UAL', 'UA', 'United Airlines', 'UNITED']], ['DLH', ['DLH', 'LH', 'Lufthansa', 'LUFTHANSA']]]);
const record: FlightRecord = {
  id: 'd/def456/1', icao24: 'def456', cs: 'UAL99', r: null, ty: null, al: 'UAL',
  dep: { ap: 'KORD', t: 1791774000, conf: 'ground' }, arr: { ap: 'KDEN', t: 1791781200, conf: 'ground' }, km: 1430, maxAltFt: 36_000, hours: [3],
};
const aircraft = (icao24: string, callsign: string) => ({
  icao24, callsign, originCountry: '', longitude: -100, latitude: 40, baroAltitude: 10_668,
  velocity: 240, trueTrack: 90, onGround: false, lastContact: 1,
});

function setup() {
  render(<QueryClientProvider client={new QueryClient()}><SearchBar /></QueryClientProvider>);
  return { user: userEvent.setup(), input: screen.getByRole('combobox', { name: 'Search flights, routes and airports' }) };
}

describe('SearchBar', () => {
  beforeEach(() => {
    useCatalogStore.setState({ records: [record], airports, airlines, dayDate: '2026-10-12' });
    useFlightStore.getState().setFlights([aircraft('abc123', 'UAL12'), aircraft('abc124', 'UAL13'), aircraft('abc125', 'DLH4')]);
    useUiStore.setState({ loadedHour: 7, pendingSeek: null });
  });
  afterEach(() => {
    cleanup();
    act(() => {
      useFilterStore.getState().resetFilters();
      useFlightStore.setState({ flights: new Map(), fleet: null, selectedFlightId: null });
      useCatalogStore.setState({ records: [], airports: new Map(), airlines: new Map() });
      useUiStore.setState({ loadedHour: null, pendingSeek: null });
      useGlobeApi.setState({ api: null });
    });
  });

  it('leaves the globe alone while typing, and filters only when asked', async () => {
    const { user, input } = setup();
    await user.type(input, 'united');
    const only = await screen.findByRole('option', { name: /Show only these 2 aircraft/ });
    expect(useFilterStore.getState().searchQuery).toBe('');
    await user.click(only);
    expect(useFilterStore.getState().searchQuery).toBe('united');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(useFilterStore.getState().searchQuery).toBe('');
    expect(input).toHaveFocus();
  });

  it('moves through the options with the arrow keys and selects with Enter', async () => {
    const { user, input } = setup();
    await user.type(input, 'UA1');
    await screen.findByRole('option', { name: /UAL13/ });
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const option = screen.getByRole('option', { name: /UAL13/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', option.id);
    expect(input).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(useFlightStore.getState().selectedFlightId).toBe('abc124');
  });

  it('gives heights and counts for the clock’s time', async () => {
    useFlightStore.getState().setFlights([
      {
        ...aircraft('abc123', 'UAL12'),
        track: [
          { longitude: 0, latitude: 0, altitude: 3048, timestamp: 1000 },
          { longitude: 1, latitude: 0, altitude: 3048, timestamp: 1600 },
          { longitude: 2, latitude: 0, altitude: 10_668, timestamp: 2200 },
        ],
      },
      aircraft('abc124', 'UAL13'),
      { ...aircraft('abc126', 'UAL14'), lastContact: 1300 },
    ]);
    act(() => useUiStore.getState().seek(1_300_000));
    const { user, input } = setup();
    await user.type(input, 'united');
    expect(await screen.findByRole('option', { name: /Show only these 2 aircraft/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /UAL12/ })).toHaveTextContent('10,000 ft');
    expect(screen.getByRole('option', { name: /UAL13/ })).not.toHaveTextContent('ft');
    act(() => useUiStore.setState({ playbackTime: null, seekRequest: null }));
  });

  it('reaches a flight outside the loaded hour by moving the clock', async () => {
    const { user, input } = setup();
    await user.type(input, 'UAL99');
    await user.click(await screen.findByRole('option', { name: /UAL99/ }));
    expect(useFlightStore.getState().selectedFlightId).toBe('def456');
    expect(useUiStore.getState().pendingSeek?.time.getTime()).toBe(1791774000 * 1000);
  });

  it('flies to an airport and then lists its flights', async () => {
    const flyOver = vi.fn();
    useGlobeApi.setState({ api: { flyOver } as unknown as GlobeApi });
    useUiStore.setState({ introOpen: true });
    const { user, input } = setup();
    await user.type(input, 'chicago');
    const group = await screen.findByRole('group', { name: 'Airports' });
    await user.click(within(group).getByRole('option', { name: /ORD/ }));
    expect(flyOver).toHaveBeenCalledWith(expect.objectContaining({ longitude: -87.9, latitude: 41.98 }));
    expect(useUiStore.getState().introOpen).toBe(false);
    expect(await screen.findByRole('option', { name: /UAL99/ })).toHaveTextContent('ORD → DEN');
  });

  it('says when nothing matches and suggests the nearest spelling', async () => {
    const { user, input } = setup();
    await user.type(input, 'lufthnsa');
    await user.click(await screen.findByRole('option', { name: 'Lufthansa' }));
    expect(input).toHaveValue('Lufthansa');
    expect(await screen.findByRole('option', { name: /DLH4/ })).toBeInTheDocument();
  });

  it('offers examples that work when the field is empty', async () => {
    const { user, input } = setup();
    await user.click(input);
    const [example] = within(screen.getByRole('group', { name: 'Try one of these' })).getAllByRole('option');
    await user.click(example);
    expect(await screen.findByRole('group', { name: 'Flights' })).toBeInTheDocument();
  });

  it('opens for "/" but not for focus that only comes back to the field', async () => {
    renderHook(() => useShortcuts());
    const { user, input } = setup();
    act(() => input.focus());
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    act(() => input.blur());
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('/');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveValue('');
  });

  it('closes the list on Escape first, then clears the text', async () => {
    const { user, input } = setup();
    await user.type(input, 'UA1');
    await screen.findByRole('option', { name: /UAL13/ });
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveValue('UA1');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
  });
});
