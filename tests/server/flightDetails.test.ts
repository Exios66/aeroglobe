// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMockFlightDetail } from '../../server/data';
import { resolveFlightDetail } from '../../server/services/flightDetails';
import type { FlightDetail } from '../../src/types/flight';

vi.mock('../../server/data', () => ({ getMockFlightDetail: vi.fn() }));

describe('resolveFlightDetail fallback', () => {
  const sample = { flightNumber: 'SAMPLE1' } as FlightDetail;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv('AVIATIONSTACK_KEY', 'synthetic-test-key');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    vi.mocked(getMockFlightDetail).mockReset().mockReturnValue(sample);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('resolves sample detail directly when credentials are absent', async () => {
    vi.stubEnv('AVIATIONSTACK_KEY', '');
    expect(await resolveFlightDetail({ icao24: 'abc123', callsign: 'AA1' })).toBe(sample);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getMockFlightDetail).toHaveBeenCalledExactlyOnceWith('abc123');
  });

  it('uses sample detail when the callsign is unavailable', async () => {
    expect(await resolveFlightDetail({ icao24: 'abc123' })).toBe(sample);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { ok: false, status: 429 },
    { ok: true, json: async () => ({ data: [] }) },
    { ok: true, json: async () => ({}) },
    { ok: true, json: async () => { throw new SyntaxError('invalid'); } },
  ])('uses sample detail when provider detail is unusable: %j', async (response) => {
    fetchMock.mockResolvedValue(response);
    expect(await resolveFlightDetail({ icao24: 'abc123', callsign: 'AA1' })).toBe(sample);
    expect(getMockFlightDetail).toHaveBeenCalledExactlyOnceWith('abc123');
  });

  it('returns null when both the provider and sample lookup have no detail', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    vi.mocked(getMockFlightDetail).mockReturnValue(null);
    expect(await resolveFlightDetail({ icao24: 'unknown', callsign: 'AA1' })).toBeNull();
  });

  describe('with an answer from the provider', () => {
    const answer = {
      airline: { name: 'United Airlines', iata: 'UA' },
      flight: { number: '123', iata: 'UA123' },
      departure: { airport: "Chicago O'Hare International", iata: 'ORD', scheduled: '2026-11-08T18:00:00+00:00' },
      arrival: { airport: 'Denver International', iata: 'DEN', scheduled: '2026-11-08T20:40:00+00:00' },
      flight_status: 'active',
      aircraft: { registration: 'N12345', iata: 'B739' },
    };
    const answerWith = (flight: object) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [flight] }) });

    it('asks by the ICAO flight code, which is what a callsign is, and gives up after a while', async () => {
      answerWith(answer);
      await resolveFlightDetail({ icao24: 'abc123', callsign: 'UAL123 ' });
      const [url, init] = fetchMock.mock.calls[0];
      expect(new URL(url).searchParams.get('flight_icao')).toBe('UAL123');
      expect(new URL(url).searchParams.has('flight_iata')).toBe(false);
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('returns the route without places on the globe, which the provider does not give', async () => {
      answerWith(answer);
      const detail = await resolveFlightDetail({ icao24: 'abc123', callsign: 'UAL123' });
      expect(detail).toEqual({
        flightNumber: 'UA123', airline: 'United Airlines', airlineIata: 'UA',
        originIata: 'ORD', originCity: "Chicago O'Hare International",
        destinationIata: 'DEN', destinationCity: 'Denver International',
        departureTime: '2026-11-08T18:00:00+00:00', arrivalTime: '2026-11-08T20:40:00+00:00',
        status: 'active', aircraftType: 'B739', registration: 'N12345', routeCoordinates: [],
      });
      expect(getMockFlightDetail).not.toHaveBeenCalled();
    });

    it('leaves what the provider does not say empty', async () => {
      answerWith({ flight: { number: '123' } });
      expect(await resolveFlightDetail({ icao24: 'abc123', callsign: 'UAL123' })).toEqual({
        flightNumber: '123', airline: '', airlineIata: '', originIata: '', originCity: '', destinationIata: '', destinationCity: '',
        departureTime: '', arrivalTime: '', status: 'active', aircraftType: '', registration: '', routeCoordinates: [],
      });
    });
  });
});
