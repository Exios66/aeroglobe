import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tour } from '../../src/components/intro/Tour';
import { tourStops } from '../../src/components/intro/tourStops';
import { FeedValue } from '../../src/components/layout/feed';
import { useGlobeApi, type GlobeApi } from '../../src/globe/globeApi';
import { skyInsights } from '../../src/sim/insights';
import { useFlightStore, useUiStore } from '../../src/store';
import type { AirlineRow } from '../../src/services/staticData';
import type { Flight } from '../../src/types/flight';

const END = Date.UTC(2026, 10, 8, 18, 58, 33);
const initial = useUiStore.getState();
const aircraft = (icao24: string, partial: Partial<Flight> = {}): Flight => ({
  icao24, callsign: null, originCountry: '', longitude: -81, latitude: 28, baroAltitude: 9_000, velocity: 200, trueTrack: 0,
  onGround: false, lastContact: END / 1000, ...partial,
});
const FLIGHTS = [
  aircraft('aaaaaa'), aircraft('bbbbbb', { longitude: -30, latitude: 50 }),
  aircraft('a97c49', { callsign: 'CKS579 ', velocity: 321, longitude: 133, latitude: 36 }),
];
const CONTEXT = { kind: 'recording', clock: 'utc', units: 'aviation', palette: 'dusk', sunlight: true, projects: true, recordedEnd: END } as const;

const flyOver = vi.fn();
const home = vi.fn();
const show = () => render(
  <FeedValue value={{ source: 'snapshot', stale: false, isLoading: false, error: null, retry: () => undefined }}>
    <button type="button" data-tour-trigger>Tour</button>
    <Tour />
    <input type="range" aria-label="Time" />
  </FeedValue>,
);

beforeEach(() => {
  flyOver.mockClear();
  home.mockClear();
  useGlobeApi.getState().setApi({ flyOver, home } as unknown as GlobeApi);
  useUiStore.setState({ ...initial, tourStep: 0, playbackSpeed: 60, timeWindow: { start: END - 30_000, recordedEnd: END, end: END + 3_600_000 } }, true);
  useFlightStore.setState({ selectedFlightId: null });
  useFlightStore.getState().setFlights(FLIGHTS);
});
afterEach(() => {
  cleanup();
  useGlobeApi.getState().setApi(null);
});

describe('tour stops', () => {
  it('quotes counts from the data', () => {
    const stops = tourStops(skyInsights(FLIGHTS, END), CONTEXT);
    expect(stops.map(({ id }) => id)).toEqual(['light', 'atlantic', 'busiest', 'flight', 'time', 'finish'].filter((id) => id !== 'busiest'));
    expect(stops[1].body).toContain('Only 1 aircraft showed');
    expect(stops[2].title).toBe('The fastest aircraft, CKS579');
    expect(stops[2].body).toContain('624 kt (1,156 km/h) over the ground at 29,500 ft');
  });

  it('speaks of fainter aircraft over the ocean only if some were out of range', () => {
    const insights = { ...skyInsights(FLIGHTS, END), northAtlantic: 200 };
    const body = (northAtlanticUnheard: number) => tourStops({ ...insights, northAtlanticUnheard }, CONTEXT)[1].body;
    expect(body(90)).toContain('The fainter ones were out of range');
    expect(body(0)).not.toContain('fainter');
  });

  it('prefers an airline in daylight, and calls it the fastest only if it is', () => {
    const airlines = new Map<string, AirlineRow>([['AAL', ['AAL', 'AA', 'American Airlines', 'AMERICAN']]]);
    const american = aircraft('ab271f', { callsign: 'AAL1440', velocity: 298 });
    const stopFor = (flights: Flight[]) => tourStops(skyInsights(flights, END, [], airlines), CONTEXT).find(({ id }) => id === 'flight')!;
    const alone = stopFor([...FLIGHTS, american]);
    expect(alone).toMatchObject({ flight: 'ab271f', title: 'The fastest aircraft in daylight, AAL1440' });
    expect(alone.body).toContain('This American Airlines flight was doing 579 kt');
    expect(stopFor([...FLIGHTS, american, aircraft('a2d023', { callsign: 'N280YB', velocity: 300 })]).title)
      .toBe('A fast flight in daylight, AAL1440');
    expect(stopFor([american]).title).toBe('The fastest aircraft, AAL1440');
  });

  it('never says simulated tracks were observed', () => {
    const busy = Array.from({ length: 5 }, (_, i) => aircraft(`00000${i}`));
    for (const projects of [true, false]) {
      const text = tourStops(skyInsights(busy, END), { ...CONTEXT, kind: 'simulated', projects })
        .map(({ title, body }) => `${title} ${body}`).join(' ');
      expect(text).not.toMatch(/observed|record/);
    }
  });

  it('does not explain gaps in simulated traffic by receivers, or claim projection that is off', () => {
    const stops = tourStops(skyInsights(FLIGHTS, END), { ...CONTEXT, kind: 'simulated', projects: false, units: 'metric' });
    expect(stops.some(({ id }) => id === 'atlantic')).toBe(false);
    expect(stops.find(({ id }) => id === 'flight')!.body).toContain('1,156 km/h over the ground at 9,000 m');
    expect(stops.find(({ id }) => id === 'time')!.title).toBe('Move through the sample');
  });
});

describe('Tour', () => {
  it('moves the camera for each view and follows the chosen aircraft, then lets go', async () => {
    show();
    expect(screen.getByRole('heading')).toHaveFocus();
    expect(screen.getByText('Step 1 of 5')).toBeInTheDocument();
    await waitFor(() => expect(flyOver).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(useFlightStore.getState().selectedFlightId).toBe('a97c49');
    expect(useUiStore.getState().followMode).toBe('chase');

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
    expect(useUiStore.getState().followMode).toBe('free');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(useUiStore.getState().tourStep).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Tour' })).toHaveFocus();
  });

  it('starts at the recorded moment, slowly, and restores the speed', () => {
    show();
    expect(useUiStore.getState().seekRequest).toMatchObject({ time: END });
    expect(useUiStore.getState().playbackSpeed).toBe(10);
    act(() => useUiStore.getState().setTourStep(null));
    expect(useUiStore.getState().playbackSpeed).toBe(60);
  });

  it('is driven by arrow keys, except inside a slider, and closed by Escape', () => {
    show();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(useUiStore.getState().tourStep).toBe(1);
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    expect(useUiStore.getState().tourStep).toBe(1);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(useUiStore.getState().tourStep).toBe(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(useUiStore.getState().tourStep).toBeNull();
  });

  it('leads from its last step to how it was built', () => {
    useUiStore.setState({ tourStep: 3 });
    show();
    expect(screen.queryByRole('button', { name: 'How it was built' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'How it was built' }));
    expect(useUiStore.getState()).toMatchObject({ tourStep: null, drawer: 'about' });
  });

  it('goes back to the whole globe when closed while following the aircraft', async () => {
    useUiStore.setState({ tourStep: 2 });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Close tour' }));
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
    await waitFor(() => expect(home).toHaveBeenCalled());
  });
});
