import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Credits } from '../../src/components/layout/Credits';
import { useCatalogStore, useUiStore } from '../../src/store';

vi.mock('../../src/globe/environment', () => ({ globeCredits: () => [] }));

afterEach(cleanup);

describe('Credits', () => {
  it('names the source of the day on the globe, not of one still loading', () => {
    useCatalogStore.setState({ dayDate: '2026-11-08' });
    useUiStore.setState({
      dataDays: [
        { date: '2026-11-08', source: 'opensky', attribution: '© OpenSky Network' },
        { date: '2026-10-12', source: 'simulated', attribution: 'Simulated by AeroGlobe' },
      ],
      selectedDataDay: '2026-10-12',
    });
    render(<Credits />);
    expect(screen.getByRole('link', { name: '© OpenSky Network' })).toBeInTheDocument();
    expect(screen.queryByText('Simulated by AeroGlobe')).toBeNull();
  });
});
