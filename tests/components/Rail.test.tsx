import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rail } from '../../src/components/layout/Rail';
import { useGlobeApi, type GlobeApi } from '../../src/globe/globeApi';
import { useShortcuts } from '../../src/hooks/useShortcuts';
import { useCatalogStore, useFilterStore, useFlightStore, useUiStore } from '../../src/store';

const initial = useUiStore.getState();

beforeEach(() => {
  useUiStore.setState(initial, true);
  useFilterStore.getState().resetFilters();
  useFlightStore.setState({ selectedFlightId: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useGlobeApi.getState().setApi(null);
});

describe('Rail', () => {
  it('opens one drawer at a time and says which', () => {
    render(<Rail />);
    const traffic = screen.getByRole('button', { name: 'Traffic' });
    const display = screen.getByRole('button', { name: 'Display' });
    expect(traffic).toHaveAttribute('aria-controls', 'drawer-traffic');
    fireEvent.click(traffic);
    expect(traffic).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(display);
    expect(traffic).toHaveAttribute('aria-expanded', 'false');
    expect(display).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(display);
    expect(useUiStore.getState().drawer).toBeNull();
  });

  it('shows how many filters are on', () => {
    useFilterStore.getState().setFilter({ regions: ['europe'], altitudeRange: [10_000, 45_000] });
    render(<Rail />);
    expect(screen.getByRole('button', { name: 'Filters, 2 active' })).toBeInTheDocument();
  });

  it('starts and stops the tour, and opening a drawer ends it', () => {
    render(<Rail />);
    const tour = screen.getByRole('button', { name: 'Tour' });
    fireEvent.click(tour);
    expect(useUiStore.getState().tourStep).toBe(0);
    expect(tour).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Traffic' }));
    expect(useUiStore.getState().tourStep).toBeNull();
    expect(useUiStore.getState().drawer).toBe('traffic');
  });

  it('opens the About panel, ends the tour for it, and keeps the link to the code', () => {
    useUiStore.getState().setTourStep(1);
    render(<Rail />);
    const about = screen.getByRole('button', { name: 'About' });
    expect(about).toHaveAttribute('aria-controls', 'drawer-about');
    fireEvent.click(about);
    expect(useUiStore.getState()).toMatchObject({ tourStep: null, drawer: 'about' });
    expect(screen.getByRole('link', { name: 'GitHub' })).toBeInTheDocument();
  });

  it('has no tour without a globe', () => {
    useUiStore.getState().setGlobeFailed();
    render(<Rail />);
    expect(screen.getByRole('button', { name: 'Tour' })).toBeDisabled();
  });

  it('copies a link to the current moment and view, and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    useGlobeApi.getState().setApi({
      currentView: () => ({ longitude: 10, latitude: 50, height: 1_000_000, heading: -90, pitch: -90 }),
    } as GlobeApi);
    useCatalogStore.setState({ dayDate: '2026-11-08' });
    useUiStore.setState({ loadedHour: 18, playbackTime: new Date(1_794_164_313_000) });
    useFlightStore.setState({ selectedFlightId: 'a97c49' });
    render(<Rail />);
    await act(async () => fireEvent.click(screen.getByTitle(/Copy a link/)));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/#day=2026-11-08&hour=18&t=1794164313&flight=a97c49&view=10,50,1000000,270,-90`,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Link copied');
  });

  it('says so when the link cannot be copied', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<Rail />);
    await act(async () => fireEvent.click(screen.getByTitle(/Copy a link/)));
    expect(screen.getByRole('status')).toHaveTextContent('The link could not be copied');
  });
});

describe('keyboard shortcuts', () => {
  function Harness() {
    useShortcuts();
    return <><input role="combobox" aria-label="Search" aria-expanded="false" aria-controls="x" /><button type="button">Other</button></>;
  }

  it('focuses search with "/" but types it inside a field', () => {
    render(<Harness />);
    const search = screen.getByRole('combobox');
    expect(fireEvent.keyDown(document.body, { key: '/' })).toBe(false);
    expect(search).toHaveFocus();
    expect(fireEvent.keyDown(search, { key: '/' })).toBe(true);
  });

  it('opens the About panel with "?", ending a tour, but types it inside a field', () => {
    useUiStore.getState().setTourStep(2);
    render(<Harness />);
    expect(fireEvent.keyDown(screen.getByRole('combobox'), { key: '?' })).toBe(true);
    expect(useUiStore.getState()).toMatchObject({ tourStep: 2, drawer: null });
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(useUiStore.getState()).toMatchObject({ tourStep: null, drawer: 'about' });
  });

  it('plays with the space bar, leaving buttons, fields and modified keys alone', () => {
    useUiStore.setState({ timeWindow: { start: 0, recordedEnd: 1000, end: 1000 }, playbackTime: new Date(0) });
    render(<Harness />);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: ' ' });
    fireEvent.keyDown(document.body, { key: ' ', ctrlKey: true });
    expect(useUiStore.getState().playbackPlaying).toBe(true);
  });
});
