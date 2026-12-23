import { distanceM } from '../../sim/geodesy';
import type { FlightSample } from '../../sim/fleet';
import { useUiStore } from '../../store';
import type { Flight, FlightDetail } from '../../types/flight';
import { formatUtcTime, formatZoneTime } from '../../utils/format';
import { Icon } from '../ui/Icon';

/** Share of the way from origin to destination, by distance to each. */
export function routeProgress(detail: FlightDetail, sample: Pick<FlightSample, 'longitude' | 'latitude'>): number | null {
  const { originCoordinates: from, destinationCoordinates: to } = detail;
  if (!from || !to) return null;
  const here: [number, number] = [sample.longitude, sample.latitude];
  const flown = distanceM(from, here);
  const total = flown + distanceM(here, to);
  return total > 0 ? flown / total : null;
}

function End({ code, city, label, at, tz, right }: {
  code: string;
  city: string;
  label: string;
  at: string;
  tz?: string;
  right?: boolean;
}) {
  const local = formatZoneTime(at, tz);
  return (
    <div className={right ? 'min-w-0 text-right' : 'min-w-0'}>
      <div className="display text-3xl">{code}</div>
      <div className="mt-0.5 truncate">{city}</div>
      <div className="mt-1.5 text-xs text-muted">{label}</div>
      <div className="figures text-[0.8125rem]">{formatUtcTime(at)}</div>
      {local && <div className="figures text-[0.8125rem] text-muted">{local} local time</div>}
    </div>
  );
}

function unknownRoute(detail: FlightDetail | undefined): string {
  const near = detail?.nearAirport;
  if (near) return `Observed near ${near.name} (${near.iata ?? near.icao}), for too short a time to show a route.`;
  if (detail?.originIata) return `Left ${detail.originCity || detail.originIata} (${detail.originIata}). Its destination was not observed.`;
  if (detail?.destinationIata) return `Landed at ${detail.destinationCity || detail.destinationIata} (${detail.destinationIata}). Its origin was not observed.`;
  return 'Its airports were not observed in this recording.';
}

/** Where the flight came from and went, or one sentence saying what is not known. */
export function RouteBlock({ flight, sample, time, loading }: {
  flight: Flight;
  sample: FlightSample | null;
  time: number;
  loading: boolean;
}) {
  const { detail } = flight;
  const clockChanges = useUiStore((state) => (state.tzOverlayOpen ? state.routeTzCrossings : null));
  if (loading) return <p role="status" className="border-t border-line/15 py-4 text-muted">Looking up its route.</p>;
  if (!detail?.originIata || !detail.destinationIata) {
    return <p className="border-t border-line/15 py-4 text-muted">{unknownRoute(detail)}</p>;
  }
  const departed = time >= Date.parse(detail.departureTime);
  const arrived = time >= Date.parse(detail.arrivalTime);
  const progress = arrived ? 1 : departed && sample ? routeProgress(detail, sample) : 0;
  return (
    <section aria-label="Route" className="border-t border-line/15 py-4">
      <div className="grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_minmax(0,auto)] items-start gap-x-3">
        <End code={detail.originIata} city={detail.originCity} label={departed ? 'Departed' : 'Departs'} at={detail.departureTime} tz={detail.originTz} />
        {progress !== null && (
          <div
            role="img"
            aria-label={`${Math.round(progress * 100)}% of the way`}
            className="relative mt-[0.9rem] h-px bg-line/35"
          >
            <span aria-hidden="true" className="absolute left-0 top-0 h-px bg-ink" style={{ width: `${progress * 100}%` }} />
            <span aria-hidden="true" className="absolute top-0 -translate-x-1/2 -translate-y-1/2" style={{ left: `${progress * 100}%` }}>
              <Icon name="plane" size={22} className="rotate-90 rounded-full bg-panel text-accent" />
            </span>
          </div>
        )}
        <End
          code={detail.destinationIata}
          city={detail.destinationCity}
          label={arrived ? 'Arrived' : 'Arrives'}
          at={detail.arrivalTime}
          tz={detail.destinationTz}
          right
        />
      </div>
      {clockChanges !== null && (
        <p className="mt-3 text-[0.8125rem] text-muted">
          {`Clocks change ${clockChanges === 1 ? 'once' : `${clockChanges} times`} along this route.`}
        </p>
      )}
    </section>
  );
}
