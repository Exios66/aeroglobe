import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LogbookPanel } from '../../src/components/logbook/LogbookPanel';
import { createMemoryLogbookStorage, type LogbookEntry } from '../../src/logbook/db';
import { setLogbookStorage, useLogbookStore } from '../../src/logbook/logbookStore';
import type { AirportRow, FlightRecord } from '../../src/services/staticData';
import { useCatalogStore, useFlightStore, useUiStore } from '../../src/store';

const airports = new Map<string, AirportRow>([
  ['KORD', ['KORD', 'ORD', "Chicago O'Hare", 'Chicago', 'US', 41.98, -87.9, 672, 'America/Chicago']],
  ['KMDW', ['KMDW', 'MDW', 'Chicago Midway', 'Chicago', 'US', 41.79, -87.75, 620, 'America/Chicago']],
  ['KDEN', ['KDEN', 'DEN', 'Denver International', 'Denver', 'US', 39.86, -104.67, 5433, 'America/Denver']],
  ['KLAX', ['KLAX', 'LAX', 'Los Angeles International', 'Los Angeles', 'US', 33.94, -118.4, 125, 'America/Los_Angeles']],
]);
const entries: LogbookEntry[] = [
  { id: '1', date: '2026-10-11', flightNumber: 'DAL456', depIcao: 'KDEN', arrIcao: 'KLAX' },
  { id: '2', date: '2026-10-12', flightNumber: 'UAL123', depIcao: 'KORD', arrIcao: 'KDEN', linkedFlightId: 'd/abc/1' },
];

async function open(stored: LogbookEntry[]) {
  setLogbookStorage(createMemoryLogbookStorage(stored));
  render(<LogbookPanel />);
  act(() => useUiStore.setState({ drawer: 'logbook' }));
  await waitFor(() => expect(useLogbookStore.getState().loaded).toBe(true));
}
/** jsdom has no `File.text`. */
const file = (content: string) => Object.assign(new File([content], 'log.json'), { text: async () => content });
const rows = () => within(screen.getByRole('list', { name: 'Flights' })).getAllByRole('listitem');

describe('LogbookPanel', () => {
  beforeEach(() => {
    useCatalogStore.setState({ records: [], airports, airlines: new Map(), dayDate: '2026-10-12' });
  });
  afterEach(() => {
    cleanup();
    act(() => useUiStore.setState({ drawer: null, pendingSeek: null, loadedHour: null, playbackPlaying: false }));
    useFlightStore.setState({ selectedFlightId: null });
  });

  it('lists flights newest first with totals', async () => {
    await open(entries);
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^ORD → DEN12 Oct 2026UAL123/), expect.stringMatching(/^DEN → LAX11 Oct 2026DAL456/),
    ]);
    const totals = screen.getByRole('region', { name: 'Totals' });
    expect(totals).toHaveTextContent(/1,5\d\d ?nmi flown/);
    expect(totals).toHaveTextContent('Flights2');
    expect(totals).toHaveTextContent('Countries1');
    expect(screen.getByText('Kept in this browser only. Nothing is uploaded.')).toBeInTheDocument();
  });

  it('undoes a deletion, single or all', async () => {
    const user = userEvent.setup();
    await open(entries);
    await user.click(screen.getByRole('button', { name: 'Delete UAL123 on 12 Oct 2026' }));
    expect(rows()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Delete all flights' }));
    expect(screen.getByText('Where have you flown?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rows()).toHaveLength(2);
  });

  it('keeps the keyboard in the panel when a button removes itself', async () => {
    const user = userEvent.setup();
    await open(entries);
    const press = async (name: string) => {
      act(() => screen.getByRole('button', { name }).focus());
      await user.keyboard('{Enter}');
    };
    await press('Delete UAL123 on 12 Oct 2026');
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAccessibleDescription('Deleted UAL123 on 12 Oct 2026.');
    await press('Undo');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a flight' })).toHaveFocus());
    await press('Dismiss message');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a flight' })).toHaveFocus());
    await press('Delete all flights');
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await press('Dismiss message');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add your first flight' })).toHaveFocus());
  });

  it('adds a flight by hand, asking when a city has several airports', async () => {
    const user = userEvent.setup();
    await open([]);
    await user.click(screen.getByRole('button', { name: 'Add your first flight' }));
    await user.type(screen.getByLabelText('From'), 'chicago');
    await user.type(screen.getByLabelText('To'), 'denver');
    await user.click(screen.getByRole('button', { name: 'Save flight' }));
    expect(screen.getByLabelText('Date')).toHaveFocus();
    expect(screen.getByLabelText('From')).toHaveAccessibleDescription(/Several airports match/);
    expect(useLogbookStore.getState().entries).toEqual([]);

    await user.type(screen.getByLabelText('Date'), '2025-06-01');
    await user.clear(screen.getByLabelText('From'));
    await user.type(screen.getByLabelText('From'), 'mdw');
    await user.type(screen.getByLabelText('Flight number'), 'wn12');
    await user.click(screen.getByRole('button', { name: 'Save flight' }));
    expect(useLogbookStore.getState().entries).toEqual([
      expect.objectContaining({ date: '2025-06-01', flightNumber: 'WN12', depIcao: 'KMDW', arrIcao: 'KDEN' }),
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('Added WN12.');
  });

  it('imports a file and says what it skipped', async () => {
    const user = userEvent.setup();
    await open([]);
    await user.upload(screen.getByLabelText('Logbook file'), file(JSON.stringify({ v: 1, entries: [entries[0], { ...entries[1], arrIcao: null }, { ...entries[1], date: '2026-02-31' }] })));
    expect(await screen.findByText('Imported 1 flight. Skipped 2 without a valid date and both airports.')).toBeInTheDocument();
    await user.upload(screen.getByLabelText('Logbook file'), file('nonsense'));
    expect(await screen.findByText(/not a logbook/)).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
  });

  it('replays an entry that belongs to the loaded day', async () => {
    const record: FlightRecord = {
      id: 'd/abc/1', icao24: 'abc', cs: 'UAL123', r: null, ty: null, al: 'UAL',
      dep: { ap: 'KORD', t: 1791774000, conf: 'ground' }, arr: { ap: 'KDEN', t: 1791781200, conf: 'ground' }, km: 1430, maxAltFt: 36_000, hours: [3],
    };
    useCatalogStore.setState({ records: [record] });
    await open(entries);
    expect(screen.getAllByRole('button', { name: /^Replay/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /^Replay/ }));
    expect(useFlightStore.getState().selectedFlightId).toBe('abc');
    expect(useUiStore.getState().drawer).toBeNull();
    expect(useUiStore.getState().pendingSeek?.time.getTime()).toBe(1791774000 * 1000);
  });
});
