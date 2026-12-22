import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../../src/components/layout/Shell';
import { useFlightStore, useUiStore } from '../../src/store';
import type { Flight } from '../../src/types/flight';

vi.mock('../../src/globe/GlobeViewer', () => ({ GlobeViewer: () => <div /> }));
vi.mock('../../src/globe/environment', () => ({ globeCredits: () => [] }));
vi.mock('../../src/hooks/useGlobe', () => ({ useGlobe: () => {} }));

const initial = useUiStore.getState();
const aircraft = (icao24: string): Flight => ({
  icao24, callsign: icao24.toUpperCase(), originCountry: '', longitude: 0, latitude: 0, baroAltitude: 9_000, velocity: 200,
  trueTrack: 0, onGround: false, lastContact: 1_794_164_313,
});

function show(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: [...query.matchAll(/max-width: (\d+)px/g)].some(([, limit]) => width <= Number(limit)),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  const { container } = render(<QueryClientProvider client={new QueryClient()}><Shell /></QueryClientProvider>);
  return container.querySelector<HTMLElement>('.shell')!;
}

const select = (icao24: string) => act(() => useFlightStore.getState().selectFlight(icao24));

beforeEach(() => {
  useUiStore.setState({ ...initial, introOpen: false }, true);
  useFlightStore.getState().setFlights([aircraft('aaaaaa'), aircraft('bbbbbb')]);
  useFlightStore.getState().selectFlight(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('side panels', () => {
  it('shows a drawer and the flight card together where both fit', () => {
    const shell = show(1440);
    fireEvent.click(screen.getByRole('button', { name: 'Traffic' }));
    select('aaaaaa');
    expect(shell.dataset).toMatchObject({ drawer: 'traffic', card: 'true' });
  });

  it('swaps the drawer for the card on a narrower window, and moves focus into it', () => {
    const shell = show(1024);
    fireEvent.click(screen.getByRole('button', { name: 'Traffic' }));
    select('aaaaaa');
    expect(shell.dataset.drawer).toBeUndefined();
    expect(shell.dataset.card).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Flight AAAAAA' })).toContainElement(document.activeElement as HTMLElement);
  });

  it('keeps the selection behind a drawer opened later', () => {
    const shell = show(1024);
    select('aaaaaa');
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    expect(shell.dataset.card).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    expect(shell.dataset.card).toBe('true');
    expect(useFlightStore.getState().selectedFlightId).toBe('aaaaaa');
  });

  it('leaves the card out of the tour where there is room for its caption alone', () => {
    const shell = show(1024);
    act(() => useUiStore.getState().setTourStep(0));
    select('aaaaaa');
    expect(shell.dataset.card).toBeUndefined();
    expect(screen.queryByRole('dialog', { name: /^Flight/ })).toBeNull();
  });
});
