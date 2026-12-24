import type { FlightDetail } from '../../src/types/flight';
import { getMockFlightDetail } from '../data';

type DetailLookupInput = {
  icao24: string;
  callsign?: string | null;
};

const REQUEST_TIMEOUT_MS = 10_000;

type AviationStackFlight = {
  airline?: {
    name?: string | null;
    iata?: string | null;
  } | null;
  flight?: {
    number?: string | null;
    iata?: string | null;
  } | null;
  departure?: {
    airport?: string | null;
    iata?: string | null;
    scheduled?: string | null;
  } | null;
  arrival?: {
    airport?: string | null;
    iata?: string | null;
    scheduled?: string | null;
  } | null;
  flight_status?: string | null;
  aircraft?: {
    registration?: string | null;
    iata?: string | null;
  } | null;
};

type AviationStackResponse = {
  data?: AviationStackFlight[];
};

function normalizeStatus(value: string | null | undefined): FlightDetail['status'] {
  switch (value) {
    case 'scheduled':
    case 'active':
    case 'landed':
    case 'cancelled':
    case 'diverted':
      return value;
    default:
      return 'active';
  }
}

async function fetchFromAviationStack({ callsign }: DetailLookupInput): Promise<FlightDetail | null> {
  const apiKey = process.env.AVIATIONSTACK_KEY;
  if (!apiKey || !callsign) {
    return null;
  }

  try {
    const url = new URL('https://api.aviationstack.com/v1/flights');
    url.searchParams.set('access_key', apiKey);
    // A callsign carries the airline's ICAO code: UAL123 is the flight sold as UA123.
    url.searchParams.set('flight_icao', callsign.trim());

    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as AviationStackResponse;
    const first = payload.data?.[0];
    if (!first) {
      return null;
    }

    // What the provider leaves out stays empty. It gives no coordinates, so no route is drawn.
    return {
      flightNumber: first.flight?.iata || first.flight?.number || callsign.trim(),
      airline: first.airline?.name || '',
      airlineIata: first.airline?.iata || '',
      originIata: first.departure?.iata || '',
      originCity: first.departure?.airport || '',
      destinationIata: first.arrival?.iata || '',
      destinationCity: first.arrival?.airport || '',
      departureTime: first.departure?.scheduled || '',
      arrivalTime: first.arrival?.scheduled || '',
      status: normalizeStatus(first.flight_status),
      aircraftType: first.aircraft?.iata || '',
      registration: first.aircraft?.registration || '',
      routeCoordinates: [],
    };
  } catch {
    return null;
  }
}

/**
 * Looks up AviationStack detail when a callsign and API key are available, falling back
 * to sample detail by icao24 for missing results or caught provider errors.
 * Returns null when neither lookup provides detail.
 */
export async function resolveFlightDetail(input: DetailLookupInput): Promise<FlightDetail | null> {
  const external = await fetchFromAviationStack(input);
  if (external) {
    return external;
  }

  return getMockFlightDetail(input.icao24);
}
