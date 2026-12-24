import type { AircraftState } from '../../src/types/flight';
import { getMockAircraftStates } from '../data';

type OpenSkyStateArray = [
  string | null,
  string | null,
  string | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  boolean | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  string | null,
  boolean | null,
  number | null,
];

type OpenSkyResponse = {
  time: number;
  states: OpenSkyStateArray[] | null;
};

type FetchFlightsOptions = {
  bbox?: [number, number, number, number];
  time?: number;
};

function mapOpenSkyState(row: OpenSkyStateArray): AircraftState | null {
  const [
    icao24,
    callsign,
    originCountry,
    _timePosition,
    lastContact,
    longitude,
    latitude,
    baroAltitude,
    onGround,
    velocity,
    trueTrack,
  ] = row;

  if (!icao24 || longitude == null || latitude == null || !originCountry || lastContact == null) {
    return null;
  }

  return {
    icao24,
    callsign: callsign?.trim() || null,
    originCountry,
    longitude,
    latitude,
    baroAltitude,
    velocity,
    trueTrack,
    onGround: Boolean(onGround),
    lastContact,
  };
}

function buildUrl({ bbox, time }: FetchFlightsOptions): string {
  const url = new URL('https://opensky-network.org/api/states/all');
  if (bbox) {
    const [lamin, lomin, lamax, lomax] = bbox;
    url.searchParams.set('lamin', String(lamin));
    url.searchParams.set('lomin', String(lomin));
    url.searchParams.set('lamax', String(lamax));
    url.searchParams.set('lomax', String(lomax));
  }

  if (time) {
    url.searchParams.set('time', String(time));
  }

  return url.toString();
}

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Fetches OpenSky states without an account, returning usable aircraft with source 'opensky' and stale false.
 * bbox is [min latitude, min longitude, max latitude, max longitude] in degrees;
 * a nonzero time requests Unix seconds instead of the current feed.
 * Empty usable results and caught request, timeout, HTTP, or payload errors return sample aircraft
 * with source 'mock' and stale true; the requested bounds/time do not filter that fallback.
 */
export async function fetchLiveAircraftStates(
  options: FetchFlightsOptions = {},
): Promise<{ flights: AircraftState[]; source: 'opensky' | 'mock'; stale: boolean }> {
  try {
    const response = await fetch(buildUrl(options), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`OpenSky request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as OpenSkyResponse;
    const flights = (payload.states ?? [])
      .map(mapOpenSkyState)
      .filter((flight): flight is AircraftState => Boolean(flight));

    if (flights.length === 0) {
      return {
        flights: getMockAircraftStates(),
        source: 'mock',
        stale: true,
      };
    }

    return {
      flights,
      source: 'opensky',
      stale: false,
    };
  } catch {
    return {
      flights: getMockAircraftStates(),
      source: 'mock',
      stale: true,
    };
  }
}
