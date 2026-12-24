import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlightCard } from '../../src/components/flight/FlightCard';
import { FeedValue } from '../../src/components/layout/feed';
import { useGlobeApi, type GlobeApi } from '../../src/globe/globeApi';
import type { AirportRow, FlightRecord } from '../../src/services/staticData';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../../src/store';
import type { Flight, FlightDetail } from '../../src/types/flight';

const DEP = Date.parse('2026-10-12T10:00:00Z') / 1000;

const detail: FlightDetail = {
  flightNumber: 'DL214', airline: 'Delta Air Lines', airlineIata: 'DL',
  originIata: 'JFK', originIcao: 'KJFK', originCity: 'New York', originCoordinates: [-73.7781, 40.6413], originTz: 'America/New_York',
  destinationIata: 'LHR', destinationIcao: 'EGLL', destinationCity: 'London', destinationCoordinates: [-0.4543, 51.47], destinationTz: 'Europe/London',
  departureTime: '2026-10-12T10:00:00.000Z', arrivalTime: '2026-10-12T17:00:00.000Z',
  status: 'active', aircraftType: 'A339', registration: 'N402DX', routeCoordinates: [],
};

/** Eastbound at 240 m/s, one point a minute for ten minutes. */
const track = Array.from({ length: 11 }, (_, i) => ({
  longitude: -73.7 + i * 0.17, latitude: 40.6, altitude: 10_668, timestamp: DEP + i * 60,
}));

const delta: Flight = {
  icao24: 'abc123', callsign: 'DAL214', originCountry: '', longitude: -72, latitude: 40.6, baroAltitude: 10_668,
  velocity: 240, trueTrack: 90, onGround: false, lastContact: DEP + 600, track,
};

function show(state: Flight, at: number) {
  useFlightStore.getState().setFlights([state]);
  useFlightStore.getState().selectFlight(state.icao24);
  useUiStore.setState({ playbackTime: new Date(at * 1000), playbackPlaying: false });
}

describe('FlightCard', () => {
  beforeEach(() => {
    useCatalogStore.setState({ records: [], airports: new Map(), airlines: new Map(), dayDate: null });
  });
  afterEach(() => {
    cleanup();
    act(() => {
      useFlightStore.setState({ flights: new Map(), fleet: null, selectedFlightId: null });
      useUiStore.setState({ playbackTime: null, playbackPlaying: false, timeWindow: null, pendingSeek: null, followMode: 'free', drawer: null });
      useSettingsStore.getState().resetSettings();
      useGlobeApi.setState({ api: null });
    });
  });

  it('shows who, where from and to, and the instruments, then closes', async () => {
    show({ ...delta, detail }, DEP + 300);
    render(<FlightCard />);
    const card = screen.getByRole('dialog', { name: 'Flight DAL214' });
    expect(card).toHaveTextContent('Delta Air Lines');
    expect(card).toHaveTextContent('Type A339, registration N402DX');
    expect(card).toHaveTextContent('Observed at 10:05 UTC');
    const route = within(card).getByRole('region', { name: 'Route' });
    expect(route).toHaveTextContent('10:00 UTC06:00 local time');
    expect(route).toHaveTextContent('17:00 UTC18:00 local time');
    expect(within(route).getByRole('img').getAttribute('aria-label')).toMatch(/^\d% of the way$/);
    expect(card).toHaveTextContent('35,000ft');
    await userEvent.click(within(card).getByRole('button', { name: 'Close flight' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('gives the altitude of a flight still in the air, though it lands before the recording ends', () => {
    const landing = track.map((point, i) => ({ ...point, altitude: i < 9 ? 6096 : 0 }));
    show({ ...delta, baroAltitude: null, onGround: true, track: landing }, DEP + 300);
    render(<FlightCard />);
    const card = screen.getByRole('dialog');
    expect(card).toHaveTextContent('20,000ft');
    expect(card).toHaveTextContent('Altitude over time');
    act(() => useUiStore.setState({ playbackTime: new Date((DEP + 590) * 1000) }));
    expect(card).toHaveTextContent('AltitudeGround');
  });

  it('marks the part of a crossing that no receiver heard', () => {
    // Two hours at 240 m/s, about 20.4 degrees of longitude here.
    const beyond = track.map((point) => ({ ...point, longitude: point.longitude + 1.7 + 20.4, timestamp: point.timestamp + 600 + 7200 }));
    const whole = [...track, ...beyond].map((point) => ({ ...point, speed: 240, heading: 90 }));
    show({ ...delta, track: whole }, DEP + 3600);
    render(<FlightCard />);
    const card = screen.getByRole('dialog');
    expect(card).toHaveTextContent('Out of range, estimated at 11:00 UTC');
    expect(card).toHaveTextContent('Altitude over timeRecordedOut of range');
    expect(card).toHaveTextContent('35,000ft');
  });

  it('says plainly what is unknown instead of showing placeholders', () => {
    show(delta, DEP + 300);
    render(<FlightCard />);
    const card = screen.getByRole('dialog');
    expect(card).toHaveTextContent('Operator DAL is not in the reference data');
    expect(card).toHaveTextContent('Its airports were not observed in this recording.');
    expect(within(card).queryByRole('button', { name: 'View route' })).not.toBeInTheDocument();
    expect(card.textContent).not.toMatch(/undefined|NaN|null|->|live/i);
  });

  it('marks projected motion as projected, and offers the way back when the aircraft is gone', async () => {
    show(delta, DEP + 600 + 720);
    render(<FlightCard />);
    expect(screen.getByText('Projected 12 min past its last observation')).toBeInTheDocument();
    act(() => useSettingsStore.getState().setSettings({ projectMotion: false }));
    expect(screen.getByText('Not on the globe at 10:22 UTC')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Go to 10:10, when it was last seen' }));
    expect(useUiStore.getState().playbackTime?.getTime()).toBe((DEP + 600) * 1000);
  });

  it('calls no position observed while nothing is known, and offers a time the loaded hour has', async () => {
    const again = track.map((point) => ({ ...point, timestamp: point.timestamp + 9000 }));
    show({ ...delta, track: [...track, ...again].map((point) => ({ ...point, speed: 240, heading: 90 })) }, DEP + 660);
    act(() => useUiStore.setState({ timeWindow: { start: DEP * 1000, recordedEnd: (DEP + 3600) * 1000, end: (DEP + 3600) * 1000 } }));
    render(<FlightCard />);
    expect(screen.getByText('Last observed at 10:10 UTC')).toBeInTheDocument();
    act(() => useUiStore.setState({ playbackTime: new Date((DEP + 8950) * 1000) }));
    expect(screen.getByText('Next observed at 12:30 UTC')).toBeInTheDocument();
    act(() => useUiStore.setState({ playbackTime: new Date((DEP + 7000) * 1000) }));
    await userEvent.click(screen.getByRole('button', { name: 'Go to 10:10, when it was last seen' }));
    expect(useUiStore.getState().playbackTime?.getTime()).toBe((DEP + 600) * 1000);
  });

  it('never calls a simulated flight observed', () => {
    show({ ...delta, callsign: 'SIM214', detail: { ...detail, airline: '' } }, DEP + 300);
    render(
      <FeedValue value={{ source: 'simulated', stale: false, isLoading: false, error: null, retry: () => undefined }}>
        <FlightCard />
      </FeedValue>,
    );
    const card = screen.getByRole('dialog');
    expect(card).toHaveTextContent('Simulated, not a real flight');
    expect(card).toHaveTextContent('Simulated position at 10:05 UTC');
    expect(card.textContent).not.toMatch(/observed|recorded/i);
  });

  it('follows the clock from one leg of the day to the next', () => {
    const leg = (n: number, dep: string, arr: string, start: number): FlightRecord => ({
      id: `d/abc123/${n}`, icao24: 'abc123', cs: 'DAL214', r: null, ty: null, al: null,
      dep: { ap: dep, t: start, conf: 'ground' }, arr: { ap: arr, t: start + 7200, conf: 'ground' }, km: 1400, maxAltFt: 35_000, hours: [],
    });
    const airport = (icao: string, iata: string, city: string, lat: number, lon: number): [string, AirportRow] => [icao, [icao, iata, city, city, 'US', lat, lon, 0, null]];
    useCatalogStore.setState({
      records: [leg(1, 'KORD', 'KDEN', DEP), leg(2, 'KDEN', 'KLAX', DEP + 10_800)],
      airports: new Map([airport('KORD', 'ORD', 'Chicago', 41.98, -87.9), airport('KDEN', 'DEN', 'Denver', 39.86, -104.67), airport('KLAX', 'LAX', 'Los Angeles', 33.94, -118.4)]),
    });
    show(delta, DEP + 300);
    render(<FlightCard />);
    expect(screen.getByRole('region', { name: 'Route' })).toHaveTextContent(/ORD.*DEN/);
    act(() => useUiStore.setState({ playbackTime: new Date((DEP + 11_000) * 1000) }));
    expect(screen.getByRole('region', { name: 'Route' })).toHaveTextContent(/DEN.*LAX/);
    expect(screen.getByRole('button', { name: /DEN → LAX/ })).toHaveAttribute('aria-current', 'true');
  });

  it('flags an altitude no airliner could reach', () => {
    show({ ...delta, baroAltitude: 37_860, track: undefined }, DEP + 600);
    render(<FlightCard />);
    expect(screen.getByText(/not plausible/)).toBeInTheDocument();
    expect(screen.queryByText('Mach, still air')).not.toBeInTheDocument();
  });

  it('leaves out a Mach number that only a tailwind explains', () => {
    show({ ...delta, track: undefined, velocity: 276 }, DEP + 600);
    render(<FlightCard />);
    expect(screen.getByText('Mach, still air')).toBeInTheDocument();
    act(() => show({ ...delta, track: undefined, velocity: 298 }, DEP + 600));
    expect(screen.queryByText('Mach, still air')).not.toBeInTheDocument();
    expect(screen.getByText('Outside air, standard day')).toBeInTheDocument();
  });

  it('drives the camera, the replay and the route view', async () => {
    const api = { viewRoute: vi.fn() } as unknown as GlobeApi;
    useGlobeApi.setState({ api });
    show({ ...delta, detail }, DEP + 500);
    render(<FlightCard />);
    await userEvent.click(screen.getByRole('radio', { name: 'Chase' }));
    expect(useUiStore.getState().followMode).toBe('chase');
    await userEvent.click(screen.getByRole('button', { name: 'View route' }));
    expect(api.viewRoute).toHaveBeenCalledWith(expect.objectContaining({ icao24: 'abc123' }));
    await userEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(useUiStore.getState()).toMatchObject({ playbackPlaying: true, playbackTime: new Date(DEP * 1000) });
  });

  it('switches every reading to metric', () => {
    useSettingsStore.getState().setSettings({ units: 'metric' });
    show(delta, DEP + 300);
    render(<FlightCard />);
    expect(screen.getByRole('dialog')).toHaveTextContent('10,670m');
    expect(screen.getByRole('dialog').textContent).not.toMatch(/\d(kt|ft)/);
  });

  it('charts a projection to the end of the playable range, and none where the next hour has the data', () => {
    show(delta, DEP + 300);
    const start = DEP * 1000;
    const recordedEnd = start + 600_000;
    useUiStore.setState({ timeWindow: { start, recordedEnd, end: recordedEnd + 3_600_000 } });
    render(<FlightCard />);
    expect(screen.getByRole('img', { name: /^Altitude from 10:00 to 11:10 UTC.* Projected after 10:10\.$/ })).toBeInTheDocument();
    act(() => useUiStore.setState({ timeWindow: { start, recordedEnd, end: recordedEnd } }));
    expect(screen.getByRole('img', { name: /^Altitude from 10:00 to 10:10 UTC/ }).getAttribute('aria-label')).not.toContain('Projected');
  });

  it('does not call a missing speed zero', () => {
    show({ ...delta, velocity: 600, track: track.map((point) => ({ ...point, longitude: -73.7, speed: 600 })) }, DEP + 300);
    render(<FlightCard />);
    const instruments = screen.getByRole('region', { name: 'Instruments' });
    expect(instruments).toHaveTextContent('Ground speedNot reported');
    expect(instruments).not.toHaveTextContent('0kt');
  });

  it('draws a cruise above 45,000 ft above that line, not on it', () => {
    const high = 47_000 * 0.3048;
    show({ ...delta, baroAltitude: high, track: track.map((point) => ({ ...point, altitude: high })) }, DEP + 300);
    render(<FlightCard />);
    const chart = screen.getByRole('img', { name: /highest 47,000 ft/ });
    const gridLine = within(chart).getByText('45,000').parentElement?.querySelector('line');
    expect(Number(chart.querySelector('circle')?.getAttribute('cy'))).toBeLessThan(Number(gridLine?.getAttribute('y1')));
  });
});
