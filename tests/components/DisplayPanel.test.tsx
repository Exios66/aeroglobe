import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DisplayPanel } from '../../src/components/display/DisplayPanel';
import { DEFAULT_SETTINGS, useSettingsStore, useUiStore, type DisplaySettings } from '../../src/store';

const settings = () => useSettingsStore.getState().settings;

describe('DisplayPanel', () => {
  beforeEach(() => {
    useSettingsStore.getState().resetSettings();
    useUiStore.setState({ drawer: 'display', tzOverlayOpen: false });
    render(<DisplayPanel />);
  });
  afterEach(() => {
    cleanup();
    act(() => {
      useSettingsStore.getState().resetSettings();
      useUiStore.setState({ drawer: null, tzOverlayOpen: false });
    });
  });

  it('has a control for every setting, and Reset undoes them all', async () => {
    const user = userEvent.setup();
    const reset = screen.getByRole('button', { name: 'Reset display settings' });
    expect(reset).toBeDisabled();
    for (const name of screen.getAllByRole('switch')) await user.click(name);
    for (const name of ['Day', 'Chart', 'Dark to light', 'Long', 'Meters and km/h', 'My time zone', 'Low']) {
      await user.click(screen.getByRole('radio', { name }));
    }
    fireEvent.change(screen.getByRole('slider', { name: 'Aircraft size' }), { target: { value: '1.5' } });
    const untouched = (Object.keys(DEFAULT_SETTINGS) as (keyof DisplaySettings)[]).filter((key) => settings()[key] === DEFAULT_SETTINGS[key]);
    expect(untouched).toEqual([]);
    expect(useUiStore.getState().tzOverlayOpen).toBe(true);
    await user.click(reset);
    expect(settings()).toEqual(DEFAULT_SETTINGS);
    expect(useUiStore.getState().tzOverlayOpen).toBe(false);
  });

  it('moves between choices with the arrow keys', async () => {
    const user = userEvent.setup();
    screen.getByRole('radio', { name: 'Satellite' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(settings().globeStyle).toBe('chart');
  });
});
