import { useTraffic } from '../../hooks/useVisibleFlights';
import { useMissingDay } from '../../hooks/useShareLink';
import { useFlightStore, useSettingsStore, useUiStore } from '../../store';
import { Button } from '../ui/Button';
import { describePicture } from './describePicture';
import { formatDay } from '../../utils/format';
import { useFeed } from './feed';

/** One sentence saying exactly what the globe shows: how many aircraft, whose data, and when. */
export function StatusLine() {
  const { source, stale, isLoading, error, retry } = useFeed();
  const total = useFlightStore((state) => state.flights.size);
  const shown = useTraffic().flights.length;
  const time = useUiStore((state) => state.playbackTime);
  const range = useUiStore((state) => state.timeWindow);
  const missingDay = useMissingDay((state) => state.day);
  const clock = useSettingsStore((state) => state.settings.clock);

  if (error) {
    return (
      <div role="alert" className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-danger">
          {total ? 'Aircraft data stopped updating' : 'Aircraft data did not load'}
          {`: ${error}`}
        </span>
        <Button className="min-h-8" onClick={retry}>Retry</Button>
      </div>
    );
  }
  if (!total) {
    return (
      <p role="status" className="text-muted">
        {isLoading ? 'Loading aircraft positions' : 'No aircraft in this recording'}
      </p>
    );
  }

  const { text, projected, note } = describePicture({
    source, stale, shown, total, time: time?.getTime() ?? null, range, clock,
  });
  return (
    <p className="figures text-ink/85" aria-busy={isLoading}>
      {text}
      {projected && <span className="block text-projected">{projected}</span>}
      {note && <span className="block text-muted">{note}</span>}
      {missingDay && (
        <span className="block text-muted">
          {`The link was to ${formatDay(Date.parse(`${missingDay}T12:00:00Z`), 'utc')}, which is no longer available`}
        </span>
      )}
    </p>
  );
}
