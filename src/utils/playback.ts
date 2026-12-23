import { headingDelta, normalizeDegrees } from '../sim/geodesy';
import type { Flight } from '../types/flight';

/** Seconds of recorded time per second of playback. Matches the historical clock plan. */
export const PLAYBACK_SPEEDS = [1, 10, 60, 300] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
export const DEFAULT_PLAYBACK_SPEED: PlaybackSpeed = 60;

/** The flight as it was at a time, between the samples around it; never extrapolated past the ends of its track. */
export function flightAtTime(flight: Flight, time: Date | null): Flight {
  const track = flight.track;
  if (!time || !track?.length) return flight;
  const seconds = time.getTime() / 1000;
  const index = track.findIndex((point) => point.timestamp >= seconds);
  const end = track[index < 0 ? track.length - 1 : index];
  const start = track[Math.max(0, index < 0 ? track.length - 1 : index - 1)];
  const duration = end.timestamp - start.timestamp;
  const fraction = duration > 0 ? Math.max(0, Math.min(1, (seconds - start.timestamp) / duration)) : 0;
  const deltaLongitude = ((end.longitude - start.longitude + 540) % 360) - 180;
  const longitude = ((start.longitude + deltaLongitude * fraction + 540) % 360) - 180;
  const between = (from: number, to: number) => from + (to - from) * fraction;
  return {
    ...flight,
    longitude,
    latitude: between(start.latitude, end.latitude),
    baroAltitude: between(start.altitude, end.altitude),
    velocity: start.speed === undefined || end.speed === undefined ? flight.velocity : between(start.speed, end.speed),
    trueTrack: start.heading === undefined || end.heading === undefined
      ? flight.trueTrack
      : normalizeDegrees(between(start.heading, start.heading + headingDelta(start.heading, end.heading))),
    lastContact: Math.max(track[0].timestamp, Math.min(seconds, track[track.length - 1].timestamp)),
  };
}
