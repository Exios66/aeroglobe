import { useRef, useState } from 'react';
import type { LogbookEntry } from '../../logbook/db';
import { useLogbookStore } from '../../logbook/logbookStore';
import type { Flight } from '../../types/flight';
import { flightLabel } from '../../search/match';
import { Button } from '../ui/Button';

/** The calendar day a flight left, where the visitor is: the day they would call it. */
function localDay(iso: string): string | null {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toEntry(flight: Flight): Omit<LogbookEntry, 'id'> | null {
  const { detail } = flight;
  const date = detail && localDay(detail.departureTime);
  if (!detail?.originIcao || !detail.destinationIcao || !date) return null;
  return {
    date,
    flightNumber: detail.flightNumber || flightLabel(flight),
    depIcao: detail.originIcao,
    arrIcao: detail.destinationIcao,
    aircraftType: detail.aircraftType || undefined,
    registration: detail.registration || undefined,
    linkedFlightId: detail.recordId,
  };
}

/** Logs the flight. Key it by flight, so its answer does not carry over to the next one. */
export function AddToLogbook({ flight }: { flight: Flight }) {
  const [result, setResult] = useState<'idle' | 'added' | 'failed'>('idle');
  const entry = toEntry(flight);
  const saving = useRef(false);
  const log = async () => {
    if (!entry || saving.current) return;
    saving.current = true;
    try {
      const { loaded, load, add } = useLogbookStore.getState();
      if (!loaded) await load();
      const { entries } = useLogbookStore.getState();
      const logged = entry.linkedFlightId && entries.some(({ linkedFlightId }) => linkedFlightId === entry.linkedFlightId);
      if (!logged) await add(entry);
      setResult('added');
    } catch {
      setResult('failed');
    } finally {
      saving.current = false;
    }
  };
  return (
    <>
      <Button
        disabled={!entry || result === 'added'}
        onClick={() => void log()}
      >
        Add to logbook
      </Button>
      {!entry && <span className="text-[0.8125rem] text-muted">Needs a known route</span>}
      {result !== 'idle' && (
        <p role="status" className={result === 'failed' ? 'w-full text-[0.8125rem] text-danger' : 'w-full text-[0.8125rem] text-muted'}>
          {result === 'added' ? 'Added to your logbook.' : 'The logbook could not be saved. Try again.'}
        </p>
      )}
    </>
  );
}
