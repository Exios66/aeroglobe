import { useMemo } from 'react';
import { PROJECTED, RECORDED, type Fleet, type FlightSample } from '../../sim/fleet';
import { verticalRate } from '../../sim/phase';
import { PROJECTION_HORIZON_S } from '../../sim/timeWindow';
import { useFlightStore, useSettingsStore, useUiStore } from '../../store';
import type { Flight } from '../../types/flight';

/** Observations further apart than this leave the path between them open to doubt. */
const LONG_GAP_S = 180;

export type SampleState = 'observed' | 'between' | 'held' | 'projected' | 'absent';

export interface LiveSample {
  /** Null when the aircraft is not on the globe at this time. */
  sample: FlightSample | null;
  state: SampleState;
  /** Unix milliseconds. */
  time: number;
  /** First and last observation, in Unix milliseconds; null when neither is known. */
  observed: [first: number, last: number] | null;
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

function classify(flight: Flight, sample: FlightSample | null, seconds: number, first: number, last: number): SampleState {
  if (!sample) return 'absent';
  if (sample.source === PROJECTED) return 'projected';
  if (seconds > last || seconds < first) return 'held';
  const track = flight.track ?? [];
  const after = track.findIndex((point) => point.timestamp >= seconds);
  return after > 0 && track[after].timestamp - track[after - 1].timestamp > LONG_GAP_S ? 'between' : 'observed';
}

export function sampleFlight(flight: Flight, fleet: Fleet | null, time: Date | null, project: boolean): LiveSample {
  const first = flight.track?.[0]?.timestamp ?? flight.lastContact;
  const last = flight.track?.at(-1)?.timestamp ?? flight.lastContact;
  const known = Number.isFinite(last) && last > 0;
  const observed: LiveSample['observed'] = known ? [first * 1000, last * 1000] : null;
  if (!fleet || !time) return { sample: reported(flight), state: 'observed', time: last * 1000, observed };
  const seconds = time.getTime() / 1000;
  const sample = fleet.sample(flight.icao24, seconds, { project, horizonS: PROJECTION_HORIZON_S });
  return { sample, state: classify(flight, sample, seconds, first, last), time: time.getTime(), observed };
}

/** Where the flight is now and how that is known, at the rate the clock is published. */
export function useFlightSample(flight: Flight): LiveSample {
  const fleet = useFlightStore((state) => state.fleet);
  const time = useUiStore((state) => state.playbackTime);
  const project = useSettingsStore((state) => state.settings.projectMotion);
  return useMemo(() => sampleFlight(flight, fleet, time, project), [flight, fleet, time, project]);
}
