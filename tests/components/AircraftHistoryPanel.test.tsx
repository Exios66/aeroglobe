import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { AircraftHistoryPanel } from '../../src/components/flight/AircraftHistoryPanel';
import type { FlightRecord } from '../../src/services/staticData';
import { useCatalogStore } from '../../src/store/catalogStore';
import { useFlightStore } from '../../src/store/flightStore';
import { useUiStore } from '../../src/store/uiStore';

function record(id: string, icao24: string, depT: number, dep: string, arr: string): FlightRecord {
  return {
    id,
    icao24,
    cs: 'UAL1',
    r: null,
    ty: null,
    al: null,
    dep: { ap: dep, t: depT, conf: 'ground' },
    arr: { ap: arr, t: depT + 300, conf: 'inferred' },
    km: 500,
    maxAltFt: 35000,
    hours: [depT],
  };
}

describe('AircraftHistoryPanel', () => {
  afterEach(cleanup);

  it('lists the airframes indexed flights and hides itself when there are none', () => {
    const history = [
      record('2026-10-12/abc123/1', 'abc123', 1760230000, 'KORD', 'KDEN'),
      record('2026-10-12/abc123/3', 'abc123', 1760340000, 'KSEA', 'KORD'),
    ];
    useCatalogStore.setState({ records: history, airports: new Map(), airlines: new Map(), dayDate: '2025-10-12' });
    const first = render(<AircraftHistoryPanel icao24="abc123" />);
    expect(screen.getByRole('region', { name: 'Aircraft history' })).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    first.unmount();
    useCatalogStore.setState({ records: [] });
    render(<AircraftHistoryPanel icao24="abc123" />);
    expect(screen.queryByRole('region', { name: 'Aircraft history' })).toBeNull();
  });

  it('seeks into the departure hour of the chosen flight', async () => {
    const user = userEvent.setup();
    const target = record('2026-10-12/abc123/3', 'abc123', 1760230000, 'KORD', 'KDEN');
    useCatalogStore.setState({ records: [target], airports: new Map(), airlines: new Map(), dayDate: '2025-10-12' });
    useFlightStore.setState({ flights: new Map(), selectedFlightId: null });
    useUiStore.setState({ loadedHour: 0, selectedHour: null, playbackPlaying: false });
    render(<AircraftHistoryPanel icao24="abc123" />);
    await user.click(screen.getByRole('button', { name: /KORD → KDEN/ }));
    expect(useFlightStore.getState().selectedFlightId).toBe('abc123');
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(1760230000 * 1000);
  });

  it('is not overtaken by another hour that is still loading', async () => {
    const user = userEvent.setup();
    const target = record('2026-10-12/abc123/3', 'abc123', 1760230000, 'KORD', 'KDEN');
    useCatalogStore.setState({ records: [target], airports: new Map(), airlines: new Map(), dayDate: '2025-10-12' });
    useUiStore.setState({ loadedHour: 0, selectedHour: 5, pendingSeek: null });
    render(<AircraftHistoryPanel icao24="abc123" />);
    await user.click(screen.getByRole('button', { name: /KORD → KDEN/ }));
    expect(useUiStore.getState()).toMatchObject({ selectedHour: 0, pendingSeek: { time: new Date(1760230000 * 1000), playing: true } });
    useUiStore.setState({ selectedHour: null, pendingSeek: null });
  });

  it('marks the row whose flight window contains the loaded track', () => {
    const other = record('2026-10-12/abc123/1', 'abc123', 1760230000, 'KORD', 'KDEN');
    const loaded = record('2026-10-12/abc123/3', 'abc123', 1760340000, 'KSEA', 'KORD');
    useCatalogStore.setState({ records: [other, loaded], airports: new Map(), airlines: new Map(), dayDate: '2025-10-12' });
    useFlightStore.setState({
      flights: new Map([['abc123', { icao24: 'abc123', callsign: null, originCountry: '', longitude: 0, latitude: 0, baroAltitude: null, velocity: null, trueTrack: null, onGround: false, lastContact: 1760340100, track: [{ longitude: 0, latitude: 0, altitude: 0, timestamp: 1760340100 }] }]]),
    });
    render(<AircraftHistoryPanel icao24="abc123" />);
    const rows = within(screen.getByRole('region', { name: 'Aircraft history' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[1]).getByRole('button')).toHaveAttribute('aria-current', 'true');
    expect(within(rows[0]).getByRole('button')).not.toHaveAttribute('aria-current');
  });

  it('says which end is known when the other is not', () => {
    const partial = record('2026-10-12/abc123/1', 'abc123', 1760230000, 'KORD', '');
    partial.arr.ap = null;
    useCatalogStore.setState({ records: [partial], airports: new Map(), airlines: new Map(), dayDate: '2025-10-12' });
    render(<AircraftHistoryPanel icao24="abc123" />);
    expect(screen.getByRole('button', { name: /^From KORD/ })).toBeInTheDocument();
  });
});
