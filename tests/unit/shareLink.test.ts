import { describe, expect, it } from 'vitest';
import { decodeSharedView, encodeSharedView, type SharedView } from '../../src/utils/shareLink';

const FULL: SharedView = {
  day: '2026-11-08',
  hour: 18,
  time: 1_794_164_313_000,
  flight: 'a97c49',
  view: { longitude: 133.659, latitude: -36.293, height: 1_200_000, heading: 12, pitch: -45 },
};

describe('share links', () => {
  it('round-trips everything', () => {
    const hash = encodeSharedView(FULL);
    expect(hash).toBe('#day=2026-11-08&hour=18&t=1794164313&flight=a97c49&view=133.659,-36.293,1200000,12,-45');
    expect(decodeSharedView(hash)).toEqual(FULL);
  });

  it('round-trips midnight and a straight-down view with defaults filled in', () => {
    const hash = encodeSharedView({ hour: 0, view: { longitude: 0, latitude: 0, height: 9_000_000 } });
    expect(decodeSharedView(hash)).toEqual({
      hour: 0, view: { longitude: 0, latitude: 0, height: 9_000_000, heading: 0, pitch: -90 },
    });
  });

  it('says nothing when there is nothing to share', () => {
    expect(encodeSharedView({})).toBe('');
    expect(decodeSharedView('')).toBeNull();
    expect(decodeSharedView('#drawer-traffic')).toBeNull();
  });

  it.each([
    '#day=2026-02-31', '#day=yesterday', '#hour=24', '#hour=-1', '#hour=1e1', '#t=99999999999', '#t=NaN', '#flight=<script>',
    '#flight=a97c4', '#view=1,2,3', '#view=181,0,1000,0,-90', '#view=0,91,1000,0,-90', '#view=0,0,1,0,-90',
    '#view=0,0,1000,400,-90', '#view=0,0,1000,0,-91', '#view=0,0,Infinity,0,-90', '#view=0,0,1000,0,', '#%E0%A4%A',
  ])('drops %s', (hash) => {
    expect(decodeSharedView(hash)).toBeNull();
  });

  it('keeps the good parts of a damaged link', () => {
    expect(decodeSharedView('#day=2026-11-08&hour=99&flight=A97C49')).toEqual({ day: '2026-11-08', flight: 'a97c49' });
  });
});
