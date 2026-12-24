import { distanceM, EARTH_RADIUS_M, fromNormal, headingDelta, normalizeDegrees, toNormal } from '../sim/geodesy';
import type { Flight, FlightTrackPoint } from '../types/flight';

/** Seconds of recorded time per second of playback. Matches the historical clock plan. */
export const PLAYBACK_SPEEDS = [1, 10, 60, 300] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
export const DEFAULT_PLAYBACK_SPEED: PlaybackSpeed = 60;

type Place = Pick<FlightTrackPoint, 'longitude' | 'latitude'>;

/** The way an aircraft flies. Over an ocean a straight line between the coordinates would be thousands of kilometres off. */
function alongGreatCircle(start: Place, end: Place, fraction: number): [number, number] {
  const from = toNormal(start.longitude, start.latitude);
  const to = toNormal(end.longitude, end.latitude);
  const angle = distanceM([start.longitude, start.latitude], [end.longitude, end.latitude]) / EARTH_RADIUS_M;
  if (angle < 1e-9) return [start.longitude, start.latitude];
  const [a, b] = [Math.sin((1 - fraction) * angle), Math.sin(fraction * angle)];
  return fromNormal(a * from[0] + b * to[0], a * from[1] + b * to[1], a * from[2] + b * to[2]);
}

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
  const between = (from: number, to: number) => from + (to - from) * fraction;
  const [longitude, latitude] = fraction === 0 ? [start.longitude, start.latitude]
    : fraction === 1 ? [end.longitude, end.latitude] : alongGreatCircle(start, end, fraction);
  return {
    ...flight,
    longitude,
    latitude,
    baroAltitude: between(start.altitude, end.altitude),
    velocity: start.speed === undefined || end.speed === undefined ? flight.velocity : between(start.speed, end.speed),
    trueTrack: start.heading === undefined || end.heading === undefined
      ? flight.trueTrack
      : normalizeDegrees(between(start.heading, start.heading + headingDelta(start.heading, end.heading))),
    lastContact: Math.max(track[0].timestamp, Math.min(seconds, track[track.length - 1].timestamp)),
  };
}
