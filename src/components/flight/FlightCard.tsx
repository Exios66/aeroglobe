import { useEffect, useRef, useState } from 'react';
import { useGlobeApi } from '../../globe/globeApi';
import { useCurrentLeg } from '../../hooks/useCurrentLeg';
import { flightLabel, operatorCode, operatorName } from '../../search/match';
import { shouldPollApi } from '../../services/api';
import { fetchFlightDetail } from '../../services/flightDetail';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore, type FollowMode } from '../../store';
import type { Flight } from '../../types/flight';
import { clockZone, countryName, formatClock, formatDuration } from '../../utils/format';
import { isPlausibleAltitude } from '../../utils/geo';
import { Button } from '../ui/Button';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { IconButton } from '../ui/IconButton';
import { Segmented } from '../ui/Segmented';
import { AddToLogbook } from './AddToLogbook';
import { AircraftHistoryPanel } from './AircraftHistoryPanel';
import { AltitudeProfile } from './AltitudeProfile';
import { Conditions } from './Conditions';
import { Instruments } from './Instruments';
import { RouteBlock } from './RouteBlock';
import { useFlightSample, type LiveSample } from './useFlightSample';
import { useSimulated } from './useSimulated';

/** A replay shorter than this is over before the camera arrives. */
const MIN_REPLAY_S = 240;

const FOLLOW: { value: FollowMode; label: string; title: string }[] = [
  { value: 'free', label: 'Free', title: 'Move the camera yourself' },
  { value: 'orbit', label: 'Orbit', title: 'Circle the aircraft as it flies' },
  { value: 'chase', label: 'Chase', title: 'Fly behind the aircraft' },
];

/** The selected flight, in the column at the right edge; a sheet on phones. */
export function FlightCard() {
  const flight = useFlightStore((state) => (state.selectedFlightId ? state.flights.get(state.selectedFlightId) ?? null : null));
  return flight && (
    <ErrorBoundary resetKey={flight.icao24} fallback={<BrokenCard />}>
      <Card flight={flight} />
    </ErrorBoundary>
  );
}

function BrokenCard() {
  return (
    <section
      role="alert"
      className="flight-card surface border-line/15 p-5"
    >
      <p className="text-muted">This flight could not be shown.</p>
      <Button className="mt-3" onClick={() => useFlightStore.getState().selectFlight(null)}>Close flight</Button>
    </section>
  );
}

/** Asks the API for the route of a flight that has none. Recorded data never needs it. */
function useFlightDetail(flight: Flight): boolean {
  const [loading, setLoading] = useState(false);
  const { icao24, callsign, detail } = flight;
  const wanted = !detail && shouldPollApi(import.meta.env);
  useEffect(() => {
    if (!wanted) return undefined;
    let cancelled = false;
    setLoading(true);
    void fetchFlightDetail(icao24, callsign)
      .then((found) => {
        if (!cancelled && found) useFlightStore.getState().setFlightDetail(icao24, found);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      setLoading(false);
    };
  }, [wanted, icao24, callsign]);
  return loading;
}

function Card({ flight: loaded }: { flight: Flight }) {
  const flight = useCurrentLeg(loaded);
  const selectFlight = useFlightStore((state) => state.selectFlight);
  const airlines = useCatalogStore((state) => state.airlines);
  const followMode = useUiStore((state) => state.followMode);
  const setFollowMode = useUiStore((state) => state.setFollowMode);
  const api = useGlobeApi((state) => state.api);
  const globeFailed = useUiStore((state) => state.globeFailed);
  const live = useFlightSample(loaded);
  const loading = useFlightDetail(flight);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { icao24, detail, track } = flight;

  // Focus moves in when a flight is chosen and returns to where it was on closing.
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      // Back in a text field, a touch screen would put its keyboard over the globe.
      const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
      const target = touch && before instanceof HTMLInputElement ? document.querySelector('[role="application"]') : before;
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    };
  }, []);
  // The heading and not a button, so that the space bar still plays and pauses.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [icao24]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Behind a drawer the card is only waiting for it to close.
      if (event.key === 'Escape' && !document.querySelector('.shell:not([data-card])')) selectFlight(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectFlight]);

  const label = flightLabel(flight);
  const code = operatorCode(flight.callsign);
  const simulated = useSimulated();
  const operator = operatorName(flight, airlines)
    ?? (simulated ? 'Simulated, not a real flight' : null)
    ?? (code ? `Operator ${code} is not in the reference data` : 'Operator not in the reference data');
  const { sample } = live;
  const airborne = !(sample ?? flight).onGround;
  const flew = !flight.onGround || track?.some(({ altitude }) => altitude > 0);
  const plausible = isPlausibleAltitude(flight.baroAltitude ?? 0);
  const replayable = !globeFailed && track && track.length > 1 && track[track.length - 1].timestamp - track[0].timestamp >= MIN_REPLAY_S;

  return (
    // Keyed so the next flight starts at the top.
    <section
      key={icao24}
      role="dialog"
      aria-label={`Flight ${label}`}
      className="flight-card surface flex flex-col border-line/15"
    >
      <header className="flex shrink-0 items-start gap-2 px-5 pb-3 pt-5 max-md:pb-2 max-md:pt-3">
        <div className="min-w-0 flex-1">
          <h2 ref={headingRef} tabIndex={-1} className="display truncate text-[1.75rem] focus-visible:outline-none max-md:text-2xl">{label}</h2>
          <p className="mt-1 truncate max-md:mt-0">{operator}</p>
          {(detail?.aircraftType || detail?.registration) && (
            <p className="truncate text-muted">
              {[detail.aircraftType && `Type ${detail.aircraftType}`, detail.registration && `registration ${detail.registration}`].filter(Boolean).join(', ')}
            </p>
          )}
          <StateLine live={live} simulated={simulated} />
        </div>
        <IconButton icon="close" label="Close flight" className="-mr-2 -mt-1" onClick={() => selectFlight(null)} />
      </header>

      <div className="scroll-area min-h-0 flex-1 px-5">
        <RouteBlock flight={flight} sample={sample} time={live.time} loading={loading} />
        {sample && <Instruments sample={sample} />}
        {!plausible && (
          <p className="border-t border-line/15 py-4 text-muted">
            The altitude it reported is not plausible. Its transponder is probably at fault.
          </p>
        )}
        {flew && plausible && <AltitudeProfile flight={flight} time={live.time} altitudeM={sample?.altitudeM ?? null} />}
        {sample && live.time > 0 && <Conditions sample={sample} time={live.time} airborne={airborne && plausible} />}
        <AircraftHistoryPanel icao24={icao24} currentId={detail?.recordId} />
        <div className="flex flex-wrap items-center gap-2 border-t border-line/15 py-4">
          {replayable && (
            <Button
              onClick={() => {
                const ui = useUiStore.getState();
                ui.seek(track[0].timestamp * 1000);
                ui.setPlaybackPlaying(true);
              }}
            >
              Replay
            </Button>
          )}
          {detail?.originCoordinates && detail.destinationCoordinates && (
            <Button disabled={!api} onClick={() => api?.viewRoute(flight)}>View route</Button>
          )}
          <AddToLogbook key={detail?.recordId ?? icao24} flight={flight} />
          <p className="w-full text-xs text-muted">
            Transponder address {icao24.toUpperCase()}
            {flight.originCountry && `, registered in ${countryName(flight.originCountry)}`}
          </p>
        </div>
      </div>

      {!globeFailed && (
        <footer className="flex shrink-0 items-center gap-3 border-t border-line/15 px-5 py-3 max-md:py-1.5">
          <span aria-hidden="true" className="text-muted">Camera</span>
          <Segmented label="Camera" labelHidden className="flex-1" value={followMode} options={FOLLOW} onChange={setFollowMode} />
        </footer>
      )}
    </section>
  );
}

/** How the position on the globe is known: observed, or worked out. */
function StateLine({ live: { state, sample, time, report }, simulated }: { live: LiveSample; simulated: boolean }) {
  const clock = useSettingsStore((store) => store.settings.clock);
  const at = (ms: number) => `${formatClock(ms, clock)} ${clockZone(clock, ms)}`;
  if (state === 'projected' && sample) {
    return (
      <p className="mt-2 max-md:mt-0.5 flex items-center gap-2 text-projected">
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-dashed border-projected" />
        {`Projected ${formatDuration(sample.projectedS)} past its last ${simulated ? 'simulated position' : 'observation'}`}
      </p>
    );
  }
  if (report === null && state !== 'absent') return <p className="mt-2 max-md:mt-0.5 text-muted">Time of observation unknown</p>;
  const later = report !== null && report > time;
  if (state === 'absent') {
    return (
      <div className="mt-2">
        <p className="text-muted">{`Not on the globe at ${at(time)}`}</p>
        {report !== null && (
          <Button className="mt-2" onClick={() => useUiStore.getState().seek(report)}>
            {`Go to ${formatClock(report, clock)}, when it was ${later ? 'next' : 'last'} ${simulated ? 'flying' : 'seen'}`}
          </Button>
        )}
      </div>
    );
  }
  if (simulated) return <p className="mt-2 max-md:mt-0.5 text-muted">{`Simulated position at ${at(time)}`}</p>;
  const words = {
    observed: `Observed at ${at(time)}`,
    crossing: `Out of range, estimated at ${at(time)}`,
    held: `${later ? 'Next' : 'Last'} observed at ${at(report!)}`,
  }[state as 'observed' | 'crossing' | 'held'];
  return (
    <p className="mt-2 max-md:mt-0.5 flex items-center gap-2 text-recorded">
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-recorded" />
      {words}
    </p>
  );
}
