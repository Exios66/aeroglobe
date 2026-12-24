import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useFlightStore, useUiStore, useCatalogStore } from '../store';
import { FlightPoller } from '../services/flightPoller';
import { shouldPollApi } from '../services/api';
import { dataBaseUrl, hourCounts, loadLatestStates } from '../services/staticData';

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const POLLING_ENABLED = shouldPollApi(import.meta.env);

type FlightDataState = {
  isLoading: boolean;
  error: string | null;
  source: string | null;
  stale: boolean;
};

/**
 * Whether the clock was sent back and has not reached the end of the loaded traffic again. OpenSky gives only current
 * traffic without an account, which would be wrong under such a clock.
 */
function isViewingPast(): boolean {
  const { seekRequest, playbackTime, timeWindow } = useUiStore.getState();
  if (!seekRequest?.past || !playbackTime || !timeWindow) return false;
  return playbackTime.getTime() < timeWindow.recordedEnd - 1000;
}

/**
 * Returns stored flights, update/playback times, and load status. While mounted it polls the API
 * when `VITE_API_BASE_URL` is set. Otherwise it loads the chosen hour, or the one the day opens
 * on, from the static data directory, reports its source and starts playing. Caught errors become status messages; existing flights remain.
 * `retry` re-runs the static load after a failure.
 */
export function useFlightData() {
  const flights = useFlightStore((state) => state.flights);
  const lastUpdated = useFlightStore((state) => state.lastUpdated);
  const setFlights = useFlightStore((state) => state.setFlights);
  const playbackTime = useUiStore((state) => state.playbackTime);
  const selectedDataDay = useUiStore((state) => state.selectedDataDay);
  const selectedHour = useUiStore((state) => state.selectedHour);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const [status, setStatus] = useState<FlightDataState>({
    isLoading: POLLING_ENABLED && flights.size === 0,
    error: null,
    source: POLLING_ENABLED ? null : 'static',
    stale: false,
  });

  useEffect(() => {
    if (POLLING_ENABLED) return undefined;

    let cancelled = false;
    const base = dataBaseUrl(import.meta.env);
    setStatus((current) => ({ ...current, isLoading: true, error: null }));

    void (async () => {
      try {
        const { states, day, days, hour, records, airports, airlines, unavailableHours } = await loadLatestStates(
          base,
          selectedDataDay,
          selectedHour,
        );
        if (cancelled) return;
        const latestContact = states.reduce(
          (latest, state) => Number.isFinite(state.lastContact) ? Math.max(latest, state.lastContact) : latest,
          -Infinity,
        );
        // Stores render before React state does. Together, new traffic is never shown under the old source.
        flushSync(() => {
          setFlights(states, Number.isFinite(latestContact) ? new Date(latestContact * 1000) : null);
          useCatalogStore.getState().setIndex(records, airports, airlines, day.date);
          const ui = useUiStore.getState();
          ui.setDataDays(days.map(({ date, source, attribution }) => ({ date, source, attribution })));
          const counts = hourCounts(day.hours);
          for (const failed of unavailableHours) if (failed >= 0 && failed < 24) counts[failed] = 0;
          ui.setDayHours(counts);
          ui.setLoadedHour(hour.h);
          const { pendingSeek } = useUiStore.getState();
          if (pendingSeek) {
            ui.setPendingSeek(null);
            ui.seek(pendingSeek.time.getTime());
            ui.setPlaybackPlaying(pendingSeek.playing);
          } else if (selectedHour != null) {
            ui.seek(Date.parse(`${day.date}T${String(hour.h).padStart(2, '0')}:00:00.000Z`));
          } else {
            // A null time lets the globe open the recording where it is most interesting.
            ui.setPlaybackTime(null);
            ui.setPlaybackPlaying(!prefersReducedMotion());
          }
          const degraded = unavailableHours.length > 0 ? `; hour ${unavailableHours.join(', ')} unavailable` : '';
          setStatus({
            isLoading: false,
            error: null,
            source: `${day.source === 'opensky' ? 'snapshot' : day.source}${degraded}`,
            stale: false,
          });
        });
      } catch (error) {
        if (cancelled) return;
        console.error(error);
        setStatus((current) => ({
          ...current,
          isLoading: false,
          error: error instanceof Error ? error.message : 'static data failed to load',
        }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedDataDay, selectedHour, attempt, setFlights]);

  useEffect(() => {
    if (!POLLING_ENABLED) return undefined;

    const poller = new FlightPoller({
      isPaused: isViewingPast,
      onData: (response) => {
        // Asked for before a jump to the past.
        if (isViewingPast()) return;
        flushSync(() => {
          setFlights(response.flights);
          setStatus({
            isLoading: false,
            error: null,
            source: response.source,
            stale: response.stale,
          });
        });
        // The clock had come back to the end of older traffic, so it goes on with the new.
        const { seekRequest, seek } = useUiStore.getState();
        if (seekRequest?.past) seek(Date.now());
      },
      onError: (error) => {
        console.error(error);
        setStatus((current) => ({
          ...current,
          isLoading: false,
          error: error.message,
        }));
      },
    });

    // Live traffic runs in real time; between polls the motion model carries it forward.
    useUiStore.getState().setPlaybackSpeed(1);
    useUiStore.getState().setPlaybackPlaying(true);
    poller.start();
    return () => {
      poller.stop();
    };
  }, [setFlights]);

  const flightList = useMemo(() => Array.from(flights.values()), [flights]);

  return {
    flights: flightList,
    flightsMap: flights,
    lastUpdated,
    playbackTime,
    retry,
    ...status,
  };
}
