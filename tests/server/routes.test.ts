// @vitest-environment node
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { serverCache } from '../../server/middleware/cache';

const REAL_AIRCRAFT = ['4ca123', 'EIN12   ', 'Ireland', 100, 100, -6, 53, 1000, false, 200, 90];

describe('API routes', () => {
  const realFetch = globalThis.fetch;
  /** Stands in for OpenSky; requests to the server under test go through. */
  const openSky = vi.fn<typeof fetch>();
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    server = createApp().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  beforeEach(() => {
    serverCache.clear();
    openSky.mockReset().mockImplementation(async () => Response.json({ time: 100, states: [REAL_AIRCRAFT] }));
    vi.stubGlobal('fetch', ((input, init) => (
      String(input).startsWith(origin) ? realFetch(input, init) : openSky(input, init)
    )) as typeof fetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  const get = async (path: string) => {
    const response = await fetch(`${origin}${path}`);
    return { status: response.status, body: await response.json() };
  };

  describe('GET /api/search', () => {
    it('does not mix sample flights into results from real traffic', async () => {
      expect(await get('/api/search?q=delta')).toEqual({ status: 200, body: { results: [], source: 'opensky' } });
      const { body } = await get('/api/search?q=ein');
      expect(body).toMatchObject({ source: 'opensky', results: [{ icao24: '4ca123', callsign: 'EIN12' }] });
    });

    it('searches the sample flights, and says so, when OpenSky does not answer', async () => {
      openSky.mockRejectedValue(new Error('offline'));
      const { body } = await get('/api/search?q=delta');
      expect(body).toMatchObject({ source: 'mock', results: [{ callsign: 'DAL214' }] });
    });
  });

  describe('GET /api/flights/live', () => {
    it.each(['abc', '-5', '0', '1.5', '1e99', '', '99999999999', '100&time=200'])('refuses time=%s', async (time) => {
      const { status, body } = await get(`/api/flights/live?time=${time}`);
      expect(status).toBe(400);
      expect(body.error).toMatch(/^Invalid time/);
      expect(openSky).not.toHaveBeenCalled();
    });

    it('passes a valid time on, and allows for a browser clock that runs a little fast', async () => {
      const soon = Math.floor(Date.now() / 1000) + 30;
      expect((await get(`/api/flights/live?time=${soon}`)).status).toBe(200);
      expect(String(openSky.mock.calls[0][0])).toContain(`time=${soon}`);
      expect((await get('/api/flights/live')).body).toMatchObject({ source: 'opensky', flights: [{ icao24: '4ca123' }] });
    });
  });
});
