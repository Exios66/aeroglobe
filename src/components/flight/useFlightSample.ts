import { useMemo } from 'react';
import { PROJECTED, RECORDED, type Fleet, type FlightSample } from '../../sim/fleet';
import { verticalRate } from '../../sim/phase';
import { PROJECTION_HORIZON_S } from '../../sim/timeWindow';
import { flightsOfAirframe } from '../../services/flightHistory';
import { buildFlightDetail } from '../../services/staticData';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../../store';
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
    headingDeg: flight.trueTrack ?? 0,
    speedMs: flight.velocity ?? 0,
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

/**
 * The flight with the details of the leg it is on at a given time. One airframe flies several
 * legs a day, so the detail attached when the hour was loaded may belong to another of them.
 */
export function useCurrentLeg(flight: Flight): Flight {
  const { records, airports, airlines } = useCatalogStore();
  const minute = useUiStore((state) => (state.playbackTime ? Math.floor(state.playbackTime.getTime() / 60_000) : null));
  const legs = useMemo(() => flightsOfAirframe(records, flight.icao24), [records, flight.icao24]);
  return useMemo(() => {
    if (minute === null || legs.length < 2) return flight;
    // Between two legs the one just finished is still the better answer.
    const leg = legs.filter((record) => record.dep.t < (minute + 1) * 60).at(-1) ?? legs[0];
    return leg.id === flight.detail?.recordId ? flight : { ...flight, detail: buildFlightDetail(leg, airports, airlines) };
  }, [flight, legs, minute, airports, airlines]);
}

/** Where the flight is now and how that is known, at the rate the clock is published. */
export function useFlightSample(flight: Flight): LiveSample {
  const fleet = useFlightStore((state) => state.fleet);
  const time = useUiStore((state) => state.playbackTime);
  const project = useSettingsStore((state) => state.settings.projectMotion);
  return useMemo(() => sampleFlight(flight, fleet, time, project), [flight, fleet, time, project]);
}
