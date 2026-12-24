import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCurrentLeg } from '../../src/hooks/useCurrentLeg';
import { buildFlightDetail, type FlightRecord } from '../../src/services/staticData';
import { useCatalogStore, useUiStore } from '../../src/store';
import type { Flight } from '../../src/types/flight';

const T0 = Date.UTC(2026, 9, 12, 12) / 1000;
const leg = (id: string, cs: string, from: number, to: number): FlightRecord => ({
  id, icao24: 'fa0001', cs, r: null, ty: null, al: null,
  dep: { ap: 'KJFK', t: T0 + from, conf: 'ground' }, arr: { ap: 'KDTW', t: T0 + to, conf: 'ground' },
  km: 800, maxAltFt: 35_000, hours: [12],
});
const FIRST = leg('one', 'SIM609', 0, 3600);
const SECOND = leg('two', 'SIM610', 9000, 12_600);

/** The callsign shown at a time, when the loaded hour attached the given leg to the aircraft. */
function callsignAt(seconds: number, loaded: FlightRecord): string | null {
  useCatalogStore.getState().setIndex([FIRST, SECOND], new Map(), new Map(), '2026-10-12');
  useUiStore.setState({ playbackTime: new Date((T0 + seconds) * 1000) });
  const flight: Flight = {
    icao24: 'fa0001', callsign: loaded.cs, originCountry: '', longitude: 0, latitude: 0, baroAltitude: 0,
    velocity: 0, trueTrack: 0, onGround: true, lastContact: T0, detail: buildFlightDetail(loaded, new Map(), new Map()),
  };
  return renderHook(() => useCurrentLeg(flight)).result.current.callsign;
}

describe('useCurrentLeg', () => {
  afterEach(() => {
    cleanup();
    useCatalogStore.getState().setIndex([], new Map(), new Map(), null);
    useUiStore.setState({ playbackTime: null });
  });

  it('names the leg being flown, whichever leg the hour was loaded with', () => {
    expect(callsignAt(1800, SECOND)).toBe('SIM609');
    expect(callsignAt(10_000, FIRST)).toBe('SIM610');
  });

  it('keeps the finished leg on the ground, until the loaded hour names the next one', () => {
    expect(callsignAt(5000, FIRST)).toBe('SIM609');
    expect(callsignAt(5000, SECOND)).toBe('SIM610');
  });
});
