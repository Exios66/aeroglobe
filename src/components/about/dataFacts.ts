import { formatDay } from '../../utils/format';
import { sourceKind, sourceName } from '../layout/describePicture';

interface DataFacts {
  /** Who collected the recorded positions and when, such as "by OpenSky on 8 Nov 2026". */
  recorded: string | null;
  /** Whether any of the aircraft are generated. */
  hasSimulated: boolean;
  /** Which days were generated, such as "12 Oct 2026". Null for simulated traffic that comes in no days. */
  simulated: string | null;
  /** Nothing has loaded, or a source is unknown, so nothing may be said to be missing. */
  unsure: boolean;
}

const listDays = (dates: string[]) => (
  dates.length === 1 ? formatDay(Date.parse(`${dates[0]}T12:00:00Z`), 'utc') : `${dates.length} days`
);

/** What this copy of the app holds. Live traffic comes in no days, so the feed's own source stands in for them. */
export function dataFacts(days: { date: string; source: string }[], feedSource: string | null): DataFacts {
  // Whether the feed is live makes no difference here: both are observations.
  const kindOf = (source: string | null) => sourceKind(source, true, null);
  const sources = days.length ? days.map(({ source }) => source) : [feedSource];
  const datesOf = (kind: string) => days.filter(({ source }) => kindOf(source) === kind).map(({ date }) => date);
  const collectors = [...new Set(sources.map(sourceName).filter((name) => name !== null))];
  const recordedDays = datesOf('recording');
  const simulatedDays = datesOf('simulated');
  return {
    recorded: collectors.length
      ? `by ${collectors.join(' and ')}${recordedDays.length ? ` on ${listDays(recordedDays)}` : ''}`
      : null,
    hasSimulated: sources.some((source) => kindOf(source) === 'simulated'),
    simulated: simulatedDays.length ? listDays(simulatedDays) : null,
    unsure: sources.some((source) => kindOf(source) === 'unknown'),
  };
}
