import type { Flight } from '../types/flight';

export type FlightPhase = 'ground' | 'climb' | 'cruise' | 'descent';

export const PHASE_LABELS: Record<FlightPhase, string> = {
  ground: 'On the ground',
  climb: 'Climbing',
  cruise: 'Level',
  descent: 'Descending',
};

/** 300 ft/min, the usual line between level flight and a climb or descent. */
const LEVEL_MS = 1.524;

/** Rate of climb over the last minute or so of observations, in m/s; null without two observations. */
export function verticalRate(flight: Flight): number | null {
  const track = flight.track;
  if (!track || track.length < 2) return null;
  const last = track[track.length - 1];
  let first = track[track.length - 2];
  for (let i = track.length - 2; i >= 0 && last.timestamp - track[i].timestamp <= 90; i--) first = track[i];
  const seconds = last.timestamp - first.timestamp;
  return seconds > 0 ? (last.altitude - first.altitude) / seconds : null;
}

export function phaseOf(onGround: boolean, verticalMs: number): FlightPhase {
  if (onGround) return 'ground';
  if (verticalMs > LEVEL_MS) return 'climb';
  return verticalMs < -LEVEL_MS ? 'descent' : 'cruise';
}

/** The phase an aircraft was in when it was last observed. */
export function flightPhase(flight: Flight): FlightPhase {
  return phaseOf(flight.onGround, verticalRate(flight) ?? 0);
}
