import { useMemo } from 'react';
import { PROJECTED, RECORDED, type Fleet, type FlightSample } from '../../sim/fleet';
import { verticalRate } from '../../sim/phase';
import { between } from '../../sim/silence';
import { PROJECTION_HORIZON_S, type TimeWindow } from '../../sim/timeWindow';
import { useFlightStore, useSettingsStore, useUiStore } from '../../store';
import type { Flight } from '../../types/flight';

export type SampleState = 'observed' | 'crossing' | 'held' | 'projected' | 'absent';

export interface LiveSample {
  /** Null when the aircraft is not on the globe at this time. */
  sample: FlightSample | null;
  state: SampleState;
  /** Unix milliseconds. */
  time: number;
  /**
   * The report in the loaded recording nearest to that time, in Unix milliseconds; for a parked aircraft the one before.
   * Null when no observation has a time.
   */
  report: number | null;
}

/** The reported state, for the moment before the motion model or the clock is ready. */
function reported(flight: Flight): FlightSample {
  return {
    source: RECORDED,
    longitude: flight.longitude,
    latitude: flight.latitude,
    altitudeM: flight.baroAltitude ?? 0,
    onGround: flight.onGround,
    headingDeg: flight.trueTrack ?? 0,
    speedMs: flight.velocity ?? 0,
    speedKnown: flight.velocity !== null,
    verticalMs: verticalRate(flight) ?? 0,
    bankDeg: 0,
    projectedS: 0,
  };
}

const nearest = (times: number[], seconds: number): number | null => times.reduce<number | null>(
  (best, time) => (best === null || Math.abs(time - seconds) < Math.abs(best - seconds) ? time : best), null,
);

export function sampleFlight(
  flight: Flight, fleet: Fleet | null, time: Date | null, project: boolean, range: TimeWindow | null = null,
): LiveSample {
  const track = flight.track ?? [];
  const times = (track.length ? track.map((point) => point.timestamp) : [flight.lastContact]).filter((at) => Number.isFinite(at) && at > 0);
  const milliseconds = (seconds: number | null) => (seconds === null ? null : seconds * 1000);
  if (!fleet || !time) {
    const last = times.at(-1) ?? flight.lastContact;
    return { sample: reported(flight), state: 'observed', time: last * 1000, report: milliseconds(times.at(-1) ?? null) };
  }
  const seconds = time.getTime() / 1000;
  const sample = fleet.sample(flight.icao24, seconds, { project, horizonS: PROJECTION_HORIZON_S });
  const live = (state: SampleState, report: number | null) => ({ sample, state, time: time.getTime(), report: milliseconds(report) });
  if (!sample) {
    // A track reaches past the loaded hour, but the clock does not.
    const within = range ? times.filter((at) => at * 1000 >= range.start && at * 1000 <= range.recordedEnd) : times;
    return live('absent', nearest(within, seconds));
  }
  const near = nearest(times, seconds);
  if (sample.source === PROJECTED) return live('projected', near);
  const after = track.findIndex((point) => point.timestamp >= seconds);
  if (near !== seconds && after < 1) return live('held', near);
  const gap = near !== seconds ? between(track[after - 1], track[after]) : 'followed';
  if (gap === 'crossing') return live('crossing', near);
  if (gap === 'unknown') return live('held', near);
  return gap === 'parked' ? live('held', track[after - 1].timestamp) : live('observed', near);
}

/** Where the flight is now and how that is known, at the rate the clock is published. */
export function useFlightSample(flight: Flight): LiveSample {
  const fleet = useFlightStore((state) => state.fleet);
  const time = useUiStore((state) => state.playbackTime);
  const project = useSettingsStore((state) => state.settings.projectMotion);
  const range = useUiStore((state) => state.timeWindow);
  return useMemo(() => sampleFlight(flight, fleet, time, project, range), [flight, fleet, time, project, range]);
}
