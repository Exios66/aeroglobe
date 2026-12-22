import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../../src/components/layout/TopBar';
import { useUiStore } from '../../src/store';

afterEach(cleanup);

describe('TopBar data source', () => {
  it.each([
    ['opensky', 'Live · OpenSky'], ['snapshot', 'OpenSky snapshot'],
    ['mock', 'Sample data'], ['fixtures', 'Sample data'], ['adsblol', 'Historical · adsb.lol'],
    ['static', 'Static preview'],
    [null, 'warming up'], ['', 'warming up'], ['unrecognised', 'warming up'],
  ])('labels source %s as %s', (source, label) => {
    render(<TopBar liveCount={0} lastUpdated={null} source={source} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('updates the source label when live data falls back to samples', () => {
    const { rerender } = render(<TopBar liveCount={1} lastUpdated={null} source="opensky" />);
    rerender(<TopBar liveCount={1} lastUpdated={null} source="mock" />);
    expect(screen.getByText('Sample data')).toBeInTheDocument();
    expect(screen.queryByText('Live · OpenSky')).not.toBeInTheDocument();
  });

  it.each(['snapshot', 'mock', 'fixtures', 'adsblol', 'static', 'snapshot; hour 3 unavailable', null])(
    'does not call %s data live', (source) => {
      render(<TopBar liveCount={12} lastUpdated={null} source={source} />);
      expect(screen.getByText('Recorded global flights')).toBeInTheDocument();
      expect(screen.queryByText(/live/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId('live-dot')).not.toBeInTheDocument();
    });

  it('says live, with the live dot, only when polling OpenSky', () => {
    render(<TopBar liveCount={12} lastUpdated={null} source="opensky" />);
    expect(screen.getByText('Live global flights')).toBeInTheDocument();
    expect(screen.getByTestId('live-dot')).toBeInTheDocument();
  });

  it('says it is loading instead of counting zero aircraft', () => {
    const { rerender } = render(<TopBar liveCount={0} lastUpdated={null} source="static" isLoading />);
    expect(screen.getByText('Loading flights…')).toBeInTheDocument();
    expect(screen.queryByText('0 aircraft')).not.toBeInTheDocument();
    expect(screen.queryByText('Never')).not.toBeInTheDocument();
    rerender(<TopBar liveCount={12446} lastUpdated={null} source="snapshot" />);
    expect(screen.getByText('12,446 aircraft')).toBeInTheDocument();
  });

  it('opens only one map panel at a time on a narrow screen', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      media: '(max-width: 767px)',
      addEventListener() {},
      removeEventListener() {},
    }));
    useUiStore.setState({ sidebarOpen: true, filterPanelOpen: false });
    render(<TopBar liveCount={1} lastUpdated={null} source="snapshot" />);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(useUiStore.getState().filterPanelOpen).toBe(true);
    expect(useUiStore.getState().sidebarOpen).toBe(false);
    vi.unstubAllGlobals();
  });
});
