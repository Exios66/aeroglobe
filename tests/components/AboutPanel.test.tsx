import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutPanel } from '../../src/components/about/AboutPanel';
import { FeedValue } from '../../src/components/layout/feed';
import { Rail, REPOSITORY_URL } from '../../src/components/layout/Rail';
import { useUiStore } from '../../src/store';

const initial = useUiStore.getState();
const RECORDED = { date: '2026-11-08', source: 'opensky' };
const SIMULATED = { date: '2026-10-12', source: 'fixtures' };

function show(source: string, days: typeof RECORDED[] = []) {
  useUiStore.setState({ ...initial, drawer: 'about', dataDays: days }, true);
  render(
    <FeedValue value={{ source, stale: false, isLoading: false, error: null, retry: () => undefined }}>
      <Rail />
      <AboutPanel />
    </FeedValue>,
  );
  return screen.getByRole('complementary', { name: 'About' });
}
const states = (panel: HTMLElement) => within(panel).getByRole('region', { name: 'What is real' }).textContent!;

function phone() {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

beforeEach(() => useUiStore.setState(initial, true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AboutPanel', () => {
  it('names the author and leads to the case study and the code, in new tabs', () => {
    const panel = show('snapshot', [RECORDED]);
    expect(panel).toHaveTextContent('Built by Jack J. Burleson');
    const links = within(panel).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Jack J. Burleson', 'https://exios66.github.io/resume/'],
      ['Read the case study', 'https://exios66.github.io/resume/projects/aeroglobe.html'],
      ['View the code', REPOSITORY_URL],
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noreferrer');
    }
  });

  it('says who recorded which day, and which day is simulated', () => {
    const text = states(show('snapshot', [RECORDED, SIMULATED]));
    expect(text).toContain('real aircraft by OpenSky on 8 Nov 2026');
    expect(text).toContain('12 Oct 2026');
  });

  it('claims no recording where there is only the simulated day', () => {
    const text = states(show('fixtures', [SIMULATED]));
    expect(text).toContain('real aircraft. There are none in this copy');
    expect(text).not.toMatch(/OpenSky|8 Nov/);
  });

  it('does not mention a simulated day that is not there', () => {
    expect(states(show('snapshot', [RECORDED]))).toContain('Generated flights, not real ones. There are none in this copy');
  });

  it('does not deny simulated traffic that comes in no days', () => {
    const text = states(show('mock'));
    expect(text).toContain('Generated flights, not real ones.');
    expect(text.match(/There are none in this copy/g)).toHaveLength(1);
  });

  it('describes live traffic, which comes in no days', () => {
    expect(states(show('opensky'))).toContain('real aircraft by OpenSky.');
  });

  it('gives focus back to its button when closed with Escape', () => {
    const panel = show('snapshot', [RECORDED]);
    fireEvent.keyDown(within(panel).getByRole('heading', { name: 'About' }), { key: 'Escape' });
    expect(useUiStore.getState().drawer).toBeNull();
    expect(screen.getByRole('button', { name: 'About' })).toHaveFocus();
  });

  it('lists the keyboard shortcuts, but not on a phone', () => {
    expect(within(show('snapshot')).getByRole('region', { name: 'Keyboard' })).toHaveTextContent('Play or pause');
    cleanup();
    phone();
    expect(within(show('snapshot')).queryByRole('region', { name: 'Keyboard' })).toBeNull();
  });
});
