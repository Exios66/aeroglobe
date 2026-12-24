import { useMemo } from 'react';
import { useMissingFromLink, type MissingFromLink } from '../../hooks/useShareLink';
import { useTraffic } from '../../hooks/useTraffic';
import { shouldPollApi } from '../../services/api';
import { useSettingsStore, useUiStore } from '../../store';
import type { TimeWindow } from '../../sim/timeWindow';
import type { Flight } from '../../types/flight';
import { formatDay } from '../../utils/format';
import { Button } from '../ui/Button';
import { describePicture } from './describePicture';
import { useFeed } from './feed';

/** What a shared link asked for and did not get. */
function describeMissing({ part, value }: MissingFromLink): string {
  if (part === 'day') return `The link was to ${formatDay(Date.parse(`${value}T12:00:00Z`), 'utc')}, which is no longer available`;
  if (part === 'hour') return `The link was to ${value.padStart(2, '0')}:00 UTC, an hour with no data`;
  return `The aircraft in the link, ${value.toUpperCase()}, is not among these`;
}

/** How many aircraft have a report in the recording's own time, and not only before and after it. */
function heardIn(flights: Iterable<Flight>, range: TimeWindow | null): number {
  let heard = 0;
  for (const { track, lastContact } of flights) {
    const within = (seconds: number) => !range || (seconds * 1000 >= range.start
      && (range.endsAtHour ? seconds * 1000 < range.recordedEnd : seconds * 1000 <= range.recordedEnd));
    if (track?.length ? track.some((point) => within(point.timestamp)) : within(lastContact)) heard += 1;
  }
  return heard;
}

/** One sentence saying exactly what the globe shows: how many aircraft, whose data, and when. */
export function StatusLine() {
  const { source, stale, isLoading, error, retry } = useFeed();
  const { flights, total, loaded } = useTraffic();
  const time = useUiStore((state) => state.playbackTime);
  const range = useUiStore((state) => state.timeWindow);
  const missing = useMissingFromLink((state) => state.missing);
  const clock = useSettingsStore((state) => state.settings.clock);

  const heard = useMemo(() => heardIn(loaded.values(), range), [loaded, range]);

  const failure = error && (
    <div role="alert" className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-danger">
        {loaded.size && shouldPollApi(import.meta.env) ? 'Aircraft data stopped updating.' : 'Aircraft data did not load. Check your connection and try again.'}
      </span>
      <Button className="min-h-8" onClick={retry}>Retry</Button>
    </div>
  );
  if (!loaded.size) {
    return failure || (
      <p role="status" className="text-muted">
        {isLoading ? 'Loading aircraft positions' : 'No aircraft in this recording'}
      </p>
    );
  }

  const { text, projected, note } = describePicture({
    source, stale, shown: flights.length, total, loaded: loaded.size, heard, time: time?.getTime() ?? null, range, clock,
  });
  return (
    <>
      <p className="figures text-ink/85" aria-busy={isLoading}>
        <span className="block text-balance">{text}</span>
        {projected && <span className="block text-projected">{projected}</span>}
        {note && <span className="block text-muted">{note}</span>}
        {missing && <span className="block text-muted">{describeMissing(missing)}</span>}
      </p>
      {failure}
    </>
  );
}
