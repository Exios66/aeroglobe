import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stubStaticDataFetch } from '../helpers/staticData';

/** Loads the stubbed day with a fresh set of stores, then opens a link on it. */
async function open(shared: import('../../src/utils/shareLink').SharedView) {
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL', '');
  stubStaticDataFetch();
  const store = await import('../../src/store');
  const { useFlightData } = await import('../../src/hooks/useFlightData');
  const link = await import('../../src/hooks/useShareLink');
  store.useSettingsStore.getState().setSettings({ projectMotion: false });
  renderHook(useFlightData);
  await waitFor(() => expect(store.useFlightStore.getState().fleet).not.toBeNull());
  link.restoreSharedView(shared);
  return { ...store, missing: () => link.useMissingFromLink.getState().missing };
}

describe('a shared link that asks for something that is not there', () => {
  beforeEach(() => vi.unstubAllEnvs());

  it('names the flight, until another is chosen', async () => {
    const { missing, useFlightStore } = await open({ flight: '478f5c' });
    await waitFor(() => expect(missing()).toEqual({ part: 'flight', value: '478f5c' }));
    useFlightStore.getState().selectFlight('abc123');
    expect(missing()).toBeNull();
  });

  it('names the hour rather than the flight that went with it', async () => {
    const { missing } = await open({ day: '2026-10-12', hour: 3, flight: '478f5c' });
    await waitFor(() => expect(missing()).toEqual({ part: 'hour', value: '3' }));
  });

  it('opens the hour that is there at its own opening time, not at the time meant for the missing one', async () => {
    const { missing, useUiStore } = await open({ day: '2026-10-12', hour: 3, time: Date.UTC(2026, 9, 12, 3, 20) });
    const range = { start: 1000, recordedEnd: 5000, end: 9000 };
    useUiStore.setState({ timeWindow: range });
    await waitFor(() => expect(missing()).toEqual({ part: 'hour', value: '3' }));
    expect(useUiStore.getState().seekRequest?.time).toBe(range.recordedEnd);
  });

  it('names the day', async () => {
    const { missing, useUiStore } = await open({ day: '2026-01-01', hour: 0 });
    await waitFor(() => expect(missing()).toEqual({ part: 'day', value: '2026-01-01' }));
    useUiStore.getState().setSelectedDataDay('2026-10-12');
    expect(missing()).toBeNull();
  });

  it.each([
    [{ day: '2026-01-01', hour: 0 }, { part: 'day', value: '2026-01-01' }],
    [{ day: '2026-10-12', hour: 3 }, { part: 'hour', value: '3' }],
  ])('keeps saying so when the aircraft of the link is there: %o', async (link, notice) => {
    const { missing, useFlightStore } = await open({ ...link, flight: 'abc123' });
    await waitFor(() => expect(useFlightStore.getState().selectedFlightId).toBe('abc123'));
    expect(missing()).toEqual(notice);
  });

  it('gives way to an hour the visitor chooses while the link is still loading', async () => {
    const { missing, useUiStore, useFlightStore } = await open({ day: '2026-10-12', hour: 3, flight: 'abc123' });
    const { fleet } = useFlightStore.getState();
    useUiStore.getState().setSelectedHour(0);
    await waitFor(() => expect(useFlightStore.getState().fleet).not.toBe(fleet));
    expect(missing()).toBeNull();
    expect(useFlightStore.getState().selectedFlightId).toBeNull();
  });

  it('says nothing when all of it is there', async () => {
    const { missing, useFlightStore } = await open({ day: '2026-10-12', hour: 0, flight: 'abc123' });
    await waitFor(() => expect(useFlightStore.getState().selectedFlightId).toBe('abc123'));
    expect(missing()).toBeNull();
  });
});
