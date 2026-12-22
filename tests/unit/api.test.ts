import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldPollApi } from '../../src/services/api';

describe('shouldPollApi', () => {
  it.each([false, true])('uses the prepared data when no API is configured (PROD=%s)', (PROD) => {
    expect(shouldPollApi({ PROD })).toBe(false);
    expect(shouldPollApi({ PROD, VITE_API_BASE_URL: '' })).toBe(false);
  });

  it.each([false, true])('polls a configured API (PROD=%s)', (PROD) => {
    expect(shouldPollApi({ PROD, VITE_API_BASE_URL: 'https://api.example.com' })).toBe(true);
  });

  it('polls through the dev server when the API is on this origin', () => {
    expect(shouldPollApi({ VITE_API_BASE_URL: '/' })).toBe(true);
  });
});

describe('requests', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ['/', '/api/flights/live'],
    ['https://api.example.com/', 'https://api.example.com/api/flights/live'],
    ['https://api.example.com', 'https://api.example.com/api/flights/live'],
  ])('joins %s to the path with one slash', async (baseUrl, expected) => {
    vi.resetModules();
    vi.stubEnv('VITE_API_BASE_URL', baseUrl);
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchLiveFlights } = await import('../../src/services/api');
    await fetchLiveFlights();
    expect(fetchMock).toHaveBeenCalledWith(expected);
  });
});
