import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FeedValue, type Feed } from '../../src/components/layout/feed';
import { resolveSeek, ticks, trackScale } from '../../src/components/timeline/scale';
import { TimeScrubber } from '../../src/components/timeline/TimeScrubber';
import { DEFAULT_SETTINGS, useCatalogStore, useSettingsStore, useUiStore } from '../../src/store';

const START = Date.UTC(2026, 10, 8, 18, 58, 0);
const RECORDED_END = START + 30_000;
const END = RECORDED_END + 3_600_000;
const initial = useUiStore.getState();

const slider = () => screen.getByRole('slider', { name: 'Playback timeline' });
/** Renders the dock over traffic from `feed`; by default a recording that has finished loading. */
function dock(feed: Partial<Feed> = {}) {
  const value: Feed = { source: 'snapshot', stale: false, isLoading: false, error: null, retry: () => undefined, ...feed };
  const wrap = (ui: ReactElement) => <FeedValue value={value}>{ui}</FeedValue>;
  const { rerender } = render(wrap(<TimeScrubber />));
  return { rerender: () => rerender(wrap(<TimeScrubber />)) };
}
const hourCounts = (populated: Record<number, number>) => Array.from({ length: 24 }, (_, hour) => populated[hour] ?? 0);

beforeEach(() => {
  useUiStore.setState({ ...initial, timeWindow: { start: START, recordedEnd: RECORDED_END, end: END }, playbackTime: new Date(START) }, true);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
  useCatalogStore.setState({ dayDate: null });
});
afterEach(cleanup);

describe('TimeScrubber playback', () => {
  it('starts at 60× and keeps the chosen speed', () => {
    dock();
    expect(screen.getByRole('radio', { name: '60×' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '300×' }));
    expect(useUiStore.getState().playbackSpeed).toBe(300);
    expect(screen.getByRole('radio', { name: '300×' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '60×' })).not.toBeChecked();
  });

  it('plays, pauses, and starts over when played at the end', () => {
    dock();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(START);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(useUiStore.getState().playbackPlaying).toBe(false);

    fireEvent.change(slider(), { target: { value: String(END) } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(RECORDED_END);
  });

  it('runs into the next hour when played at the end of one, and starts the day over at the end of the last', () => {
    const day = Date.UTC(2026, 9, 12);
    useCatalogStore.setState({ dayDate: '2026-10-12' });
    useUiStore.setState({ dayHours: hourCounts({ 4: 10, 22: 10, 23: 10 }), loadedHour: 22, playbackTime: new Date(END) });
    dock();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(useUiStore.getState()).toMatchObject({ playbackPlaying: true, selectedHour: null, seekRequest: null });

    act(() => useUiStore.setState({ loadedHour: 23, playbackPlaying: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(useUiStore.getState()).toMatchObject({
      selectedHour: 4, pendingSeek: { time: new Date(day + 4 * 3_600_000), playing: true },
    });
  });

  it('toggles looping in the settings', () => {
    dock();
    fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
    expect(useSettingsStore.getState().settings.loop).toBe(false);
  });

  it('cannot play without a globe', () => {
    useUiStore.getState().setGlobeFailed();
    dock();
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  });

  it('has nothing to play without a recording', () => {
    useUiStore.setState({ timeWindow: null, playbackTime: null });
    dock();
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(slider()).toBeDisabled();
  });
});

describe('TimeScrubber track', () => {
  it('says whether a time is recorded or projected', () => {
    dock();
    expect(slider()).toHaveAttribute('aria-valuetext', '18:58 UTC, recorded');
    expect(screen.getByRole('button', { name: 'Go to recording' })).toHaveAttribute('aria-disabled', 'true');

    fireEvent.change(slider(), { target: { value: String(Date.UTC(2026, 10, 8, 19, 10)) } });
    expect(slider()).toHaveAttribute('aria-valuetext', '19:10 UTC, projected');
    fireEvent.click(screen.getByRole('button', { name: 'Go to recording' }));
    expect(useUiStore.getState().seekRequest).toMatchObject({ time: RECORDED_END });
  });

  it('keeps the drawing from covering the bars and the slider', () => {
    dock();
    expect(slider().parentElement!.querySelector('svg')).toHaveClass('pointer-events-none');
  });

  it('moves with the keyboard and stays in range', () => {
    dock();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(START + 10_000);
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(START + 310_000);
    fireEvent.keyDown(slider(), { key: 'End' });
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(END);
    fireEvent.keyDown(slider(), { key: 'Home' });
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(START);
  });

  it('keeps playing after a seek, and pauses only while the playhead is held', () => {
    useUiStore.setState({ playbackPlaying: true });
    dock();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    fireEvent.pointerDown(slider());
    expect(useUiStore.getState().playbackPlaying).toBe(false);
    fireEvent.change(slider(), { target: { value: String(START + 60_000) } });
    fireEvent.pointerUp(window);
    expect(useUiStore.getState().playbackPlaying).toBe(true);
    expect(useUiStore.getState().playbackTime?.getTime()).toBe(START + 60_000);
  });
});

describe('TimeScrubber days and hours', () => {
  it('loads the hour chosen from the traffic bars', () => {
    useCatalogStore.setState({ dayDate: '2026-10-12' });
    useUiStore.setState({
      timeWindow: null, playbackTime: null, loadedHour: 22, dayHours: hourCounts({ 0: 10, 22: 10 }),
    });
    dock();
    expect(screen.getByRole('button', { name: '05:00 UTC, 0 aircraft' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '22:00 UTC, 10 aircraft' }));
    expect(useUiStore.getState().playbackTime?.toISOString()).toBe('2026-10-12T22:00:00.000Z');
    expect(useUiStore.getState().selectedHour).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '00:00 UTC, 10 aircraft' }));
    expect(useUiStore.getState().selectedHour).toBe(0);
  });

  it('drops a time that was waiting for another hour, and an hour that was still loading', () => {
    const day = Date.UTC(2026, 9, 12);
    useCatalogStore.setState({ dayDate: '2026-10-12' });
    useUiStore.setState({
      timeWindow: { start: day + 22 * 3_600_000, recordedEnd: day + 23 * 3_600_000, end: day + 23 * 3_600_000 },
      loadedHour: 22, selectedHour: 5, pendingSeek: { time: new Date(day + 5.5 * 3_600_000), playing: false },
      dayHours: hourCounts({ 5: 10, 11: 10, 22: 10 }),
    });
    dock({ isLoading: true });
    fireEvent.click(screen.getByRole('button', { name: '11:00 UTC, 10 aircraft' }));
    expect(useUiStore.getState()).toMatchObject({ selectedHour: 11, pendingSeek: null });
    fireEvent.click(screen.getByRole('button', { name: '22:00 UTC, 10 aircraft' }));
    expect(useUiStore.getState().selectedHour).toBe(22);
    useUiStore.setState({ selectedHour: 5 });
    fireEvent.change(slider(), { target: { value: String(day + 22.5 * 3_600_000) } });
    expect(useUiStore.getState()).toMatchObject({ selectedHour: 22, pendingSeek: { time: new Date(day + 22.5 * 3_600_000) } });
  });

  it('has no hour bars when only one hour has data', () => {
    useUiStore.setState({ dataDays: [{ date: '2026-11-08', source: 'opensky' }], loadedHour: 18, dayHours: hourCounts({ 18: 12_476 }) });
    dock();
    expect(screen.queryByRole('group', { name: 'Traffic by hour' })).toBeNull();
  });

  it('fetches another hour only when the playhead is let go, and resumes there', () => {
    const day = Date.UTC(2026, 9, 12);
    const hour = 3_600_000;
    useCatalogStore.setState({ dayDate: '2026-10-12' });
    useUiStore.setState({
      timeWindow: { start: day + 22 * hour, recordedEnd: day + 23 * hour, end: day + 23 * hour },
      playbackTime: new Date(day + 22 * hour), playbackPlaying: true, loadedHour: 22,
      dayHours: hourCounts({ 4: 10, 22: 10 }),
    });
    dock();
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: String(day + 4.5 * hour) } });
    expect(useUiStore.getState().selectedHour).toBeNull();
    expect(slider()).toHaveAttribute('aria-valuetext', '04:30 UTC, recorded');
    fireEvent.pointerUp(window);
    expect(useUiStore.getState().selectedHour).toBe(4);
    expect(useUiStore.getState().pendingSeek).toEqual({ time: new Date(day + 4.5 * hour), playing: true });
  });

  it('calls generated data simulated, not recorded', () => {
    dock({ source: 'simulated' });
    expect(slider()).toHaveAttribute('aria-valuetext', '18:58 UTC, simulated');
    expect(screen.getByText('Simulated')).toBeInTheDocument();
    expect(screen.queryByText('Recorded')).toBeNull();
  });

  it('says that the bars of a simulated day count aircraft in flight only', () => {
    useUiStore.setState({ dayHours: hourCounts({ 0: 10, 18: 371 }), loadedHour: 18 });
    useCatalogStore.setState({ dayDate: '2026-11-08' });
    dock({ source: 'simulated' });
    expect(screen.getByRole('button', { name: '18:00 UTC, 371 aircraft flying' })).toHaveAttribute('title', '18:00 UTC, 371 aircraft flying');
  });

  it('claims no recording for a source it does not know', () => {
    dock({ source: 'static' });
    expect(slider()).toHaveAttribute('aria-valuetext', '18:58 UTC, source not stated');
  });

  it('describes the day on the globe while another is chosen, whether it is loading or has failed', () => {
    useCatalogStore.setState({ dayDate: '2026-11-08' });
    useUiStore.setState({
      dataDays: [{ date: '2026-11-08', source: 'opensky' }, { date: '2026-10-12', source: 'simulated' }],
      selectedDataDay: '2026-10-12', pendingSeek: { time: new Date(Date.UTC(2026, 9, 12, 7, 30)), playing: false },
    });
    dock({ isLoading: true });
    expect(screen.getByRole('combobox', { name: 'Dataset day' })).toHaveValue('2026-10-12');
    expect(slider()).toHaveAttribute('aria-valuetext', '18:58 UTC, recorded');
    cleanup();
    dock({ error: 'failed' });
    expect(slider()).toHaveAttribute('aria-valuetext', '18:58 UTC, recorded');
  });

  it('switches between dataset days', () => {
    useUiStore.setState({ dataDays: [{ date: '2026-11-08', source: 'opensky' }, { date: '2026-10-12', source: 'fixtures' }] });
    dock();
    const picker = screen.getByRole('combobox', { name: 'Dataset day' });
    expect(picker).toHaveTextContent('12 Oct 2026, simulated');
    fireEvent.change(picker, { target: { value: '2026-10-12' } });
    expect(useUiStore.getState().selectedDataDay).toBe('2026-10-12');
  });
});

describe('altitude legend', () => {
  it('follows the units setting', () => {
    const { rerender } = dock();
    expect(screen.getByText('40,000 ft')).toBeInTheDocument();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, units: 'metric' } });
    rerender();
    expect(screen.getByText('10,000 m')).toBeInTheDocument();
  });
});

describe('track scale', () => {
  const day = Date.UTC(2026, 9, 12);
  const counts = hourCounts({ 4: 1, 5: 1, 22: 1 });
  const range = { start: day + 22 * 3_600_000, recordedEnd: day + 22.5 * 3_600_000, end: day + 23.5 * 3_600_000 };
  const scale = trackScale(range, counts, '2026-10-12')!;

  it('covers the day when several hours have data, and any projection past midnight', () => {
    expect(scale).toEqual({ start: day, end: day + 24 * 3_600_000, day });
    const late = { ...range, end: day + 24.6 * 3_600_000 };
    expect(trackScale(late, counts, '2026-10-12')!.end).toBe(late.end);
  });

  it('sends empty hours to the nearest hour with data', () => {
    expect(resolveSeek(day + 9 * 3_600_000, scale, range, counts, 22)).toEqual({ time: day + 6 * 3_600_000 - 1000, hour: 5 });
    expect(resolveSeek(day + 20 * 3_600_000, scale, range, counts, 22)).toEqual({ time: range.start, hour: null });
  });

  it('keeps ticks on round times and apart', () => {
    const times = ticks({ start: START, end: END, day: null }, 600);
    expect(times.every((time) => time % 600_000 === 0)).toBe(true);
    expect(times.length).toBeLessThanOrEqual(9);
  });
});
