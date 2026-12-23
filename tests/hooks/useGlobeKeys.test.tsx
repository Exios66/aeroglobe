import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGlobeApi, type CameraView, type GlobeApi } from '../../src/globe/globeApi';
import { pannedView, useGlobeKeys } from '../../src/hooks/useGlobeKeys';

const view: CameraView = { longitude: 0, latitude: 0, height: 100_000, heading: 0, pitch: -40 };

describe('pannedView', () => {
  it('moves up, down and sideways as the screen shows it, keeping the rest of the view', () => {
    const up = pannedView(view, 'ArrowUp');
    expect(up).toMatchObject({ height: 100_000, heading: 0, pitch: -40 });
    expect(up.latitude).toBeGreaterThan(0.1);
    expect(up.longitude).toBeCloseTo(0);
    // Facing east, the right of the screen is south.
    const right = pannedView({ ...view, heading: 90 }, 'ArrowRight');
    expect(right.latitude).toBeLessThan(-0.1);
    expect(right.longitude).toBeCloseTo(0);
  });

  it('takes longer steps from higher up, to a limit', () => {
    const step = (height: number) => pannedView({ ...view, height }, 'ArrowRight').longitude;
    expect(step(1_000_000)).toBeCloseTo(10 * step(100_000));
    expect(step(20_000_000)).toBeCloseTo(20);
  });

  it('crosses the date line and stops at the poles', () => {
    const far = { ...view, height: 20_000_000 };
    expect(pannedView({ ...far, longitude: 175 }, 'ArrowRight').longitude).toBeCloseTo(-165);
    expect(pannedView({ ...far, latitude: 80 }, 'ArrowUp').latitude).toBe(89);
  });
});

describe('useGlobeKeys', () => {
  const api = { currentView: vi.fn(() => view), flyTo: vi.fn(), zoom: vi.fn() };
  const onMove = vi.fn();
  function Globe() {
    return <div role="application" onKeyDown={useGlobeKeys(onMove)} />;
  }
  const press = (key: string, init = {}) => fireEvent.keyDown(screen.getByRole('application'), { key, ...init });

  beforeEach(() => {
    vi.clearAllMocks();
    useGlobeApi.getState().setApi(api as unknown as GlobeApi);
    render(<Globe />);
  });
  afterEach(() => {
    cleanup();
    useGlobeApi.getState().setApi(null);
  });

  it('adds quick presses together', () => {
    press('ArrowUp');
    press('ArrowUp');
    const [[first], [second]] = api.flyTo.mock.calls;
    expect(second.latitude).toBeCloseTo(first.latitude * 2);
    expect(onMove).toHaveBeenCalledTimes(2);
  });

  it('glides in small instant steps while a key is held', () => {
    press('ArrowUp');
    press('ArrowUp', { repeat: true });
    const [[first], [held, seconds]] = api.flyTo.mock.calls;
    expect(seconds).toBe(0);
    expect(held.latitude).toBeLessThan(first.latitude / 2);
  });

  it('zooms with plus and minus', () => {
    press('+');
    press('-');
    expect(api.zoom.mock.calls[0][0]).toBeLessThan(1);
    expect(api.zoom.mock.calls[1][0]).toBeGreaterThan(1);
  });

  it('leaves browser shortcuts and other keys alone', () => {
    expect(press('+', { ctrlKey: true })).toBe(true);
    expect(press('ArrowLeft', { altKey: true })).toBe(true);
    expect(press(' ')).toBe(true);
    expect(press('ArrowLeft')).toBe(false);
    expect(onMove).toHaveBeenCalledTimes(1);
  });
});
