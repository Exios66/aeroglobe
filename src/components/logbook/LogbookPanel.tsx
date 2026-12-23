import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { fromCsv, fromJson, toCsv, toJson, type LogbookImport } from '../../logbook/csvImportExport';
import type { LogbookEntry } from '../../logbook/db';
import { useLogbookStore } from '../../logbook/logbookStore';
import { logbookStats } from '../../logbook/stats';
import { airportCode } from '../../search/routeQuery';
import type { AirportRow, FlightRecord } from '../../services/staticData';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore } from '../../store';
import { distanceQuantity, formatDay } from '../../utils/format';
import { seekToFlight } from '../flight/AircraftHistoryPanel';
import { Button } from '../ui/Button';
import { Drawer, focusDrawerHeading } from '../ui/Drawer';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import { AddFlightForm } from './AddFlightForm';

/** What just happened, with the entries that an undo would put back. */
interface Notice {
  text: string;
  problem?: boolean;
  removed?: LogbookEntry[];
}

const day = (entry: LogbookEntry) => formatDay(Date.parse(`${entry.date}T00:00:00Z`));

/** The Logbook drawer: flights the visitor has taken, kept only in this browser. */
export function LogbookPanel() {
  const open = useUiStore((state) => state.drawer === 'logbook');
  const { entries, loaded, loadError, load, remove, importEntries, reset } = useLogbookStore();
  const records = useCatalogStore((state) => state.records);
  const airports = useCatalogStore((state) => state.airports);
  const units = useSettingsStore((state) => state.settings.units);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const noticeId = useId();

  useEffect(() => {
    if (open && !loaded) void load();
  }, [open, loaded, load]);

  useEffect(() => {
    if (notice?.removed) undoRef.current?.focus({ preventScroll: true });
  }, [notice]);
  /** For buttons that vanish when pressed. Waits for the panel to be drawn again. */
  const focusAdd = () => window.setTimeout(() => {
    if (addRef.current) addRef.current.focus();
    else focusDrawerHeading('logbook');
  });

  const linked = useMemo(() => {
    const wanted = new Set(entries.map((entry) => entry.linkedFlightId));
    return new Map(records.filter((record) => wanted.has(record.id)).map((record) => [record.id, record]));
  }, [entries, records]);
  const stats = useMemo(() => logbookStats(entries, airports, linked), [entries, airports, linked]);
  const distance = distanceQuantity(stats.km * 1000, units);
  const longest = distanceQuantity(stats.longestKm * 1000, units);

  const attempt = (work: Promise<unknown>, done: Notice) =>
    work.then(() => setNotice(done), () => setNotice({ text: 'The logbook could not be saved. Try again.', problem: true }));

  const importFile = async (file: File) => {
    let imported: LogbookImport;
    try {
      const text = await file.text();
      imported = /\.csv$/i.test(file.name) ? fromCsv(text) : fromJson(text);
    } catch {
      setNotice({ text: 'That file is not a logbook. Choose a JSON or CSV file saved from here.', problem: true });
      return;
    }
    const { entries: usable, skipped } = imported;
    await attempt(importEntries(usable), {
      text: `Imported ${usable.length} ${usable.length === 1 ? 'flight' : 'flights'}.${skipped ? ` Skipped ${skipped} without a valid date and both airports.` : ''}`,
      problem: skipped > 0,
    });
  };

  const replay = (record: FlightRecord) => {
    seekToFlight(record, useFlightStore.getState().selectFlight);
    useUiStore.getState().setDrawer(null);
  };

  return (
    <Drawer
      id="logbook"
      title="Logbook"
      summary="Kept in this browser only. Nothing is uploaded."
      footer={(
        <div className="flex flex-wrap items-center gap-1.5">
          <Button onClick={() => fileInputRef.current?.click()}>Import</Button>
          {entries.length > 0 && (
            <>
              <Button onClick={() => download('aeroglobe-logbook.json', toJson(entries), 'application/json')}>Save JSON</Button>
              <Button onClick={() => download('aeroglobe-logbook.csv', toCsv(entries), 'text/csv')}>Save CSV</Button>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv"
            aria-label="Logbook file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
              event.target.value = '';
            }}
          />
        </div>
      )}
    >
      {loadError && <p role="alert" className="mb-4 text-danger">{`The logbook could not be opened: ${loadError}`}</p>}
      {notice && (
        <div role="status" className="sticky top-0 z-10 mb-4 flex items-center gap-2 rounded-control bg-raised py-1 pl-3 pr-1">
          <p id={noticeId} className={notice.problem ? 'flex-1 py-1 text-danger' : 'flex-1 py-1'}>{notice.text}</p>
          {notice.removed && (
            <Button
              ref={undoRef}
              variant="plain"
              aria-describedby={noticeId}
              className="text-ink underline decoration-line/50 underline-offset-4"
              onClick={() => void attempt(importEntries(notice.removed ?? []), { text: 'Restored.' }).then(focusAdd)}
            >
              Undo
            </Button>
          )}
          <IconButton
            icon="close"
            size={16}
            label="Dismiss message"
            className="h-8 w-8"
            onClick={() => {
              setNotice(null);
              focusAdd();
            }}
          />
        </div>
      )}

      {adding ? (
        <AddFlightForm
          onDone={(message) => {
            setAdding(false);
            if (message) setNotice({ text: message });
            focusAdd();
          }}
        />
      ) : entries.length > 0 && (
        <Button ref={addRef} className="mb-5 w-full" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} />
          Add a flight
        </Button>
      )}

      {entries.length === 0 && !adding && (
        <div>
          <p className="display text-lg">Where have you flown?</p>
          <p className="mt-2 text-muted">
            Add your own flights and AeroGlobe draws each one on the globe and totals the distance.
            You can also open any aircraft with a known route and choose Add to logbook.
          </p>
          <Button ref={addRef} variant="primary" className="mt-4" onClick={() => setAdding(true)}>Add your first flight</Button>
        </div>
      )}

      {entries.length > 0 && (
        <>
          <section aria-label="Totals" className="mb-2 border-y border-line/15 py-4">
            <p className="figures">
              <span className="display text-3xl">{distance.value}</span>
              <span className="ml-1.5 text-muted">{distance.unit} flown</span>
            </p>
            <dl className="mt-3 grid grid-cols-3 gap-3">
              <Stat label="Flights" value={stats.count.toLocaleString('en-US')} />
              <Stat label="Airports" value={stats.airports.size.toLocaleString('en-US')} />
              <Stat label="Countries" value={stats.countries.size.toLocaleString('en-US')} />
              {stats.longestEntry && (
                <Stat
                  className="col-span-2"
                  label={`Longest, ${codeOf(stats.longestEntry.depIcao, airports)} → ${codeOf(stats.longestEntry.arrIcao, airports)}`}
                  value={`${longest.value} ${longest.unit}`}
                />
              )}
              {stats.hours > 0 && <Stat label="Recorded hours" value={stats.hours.toFixed(1)} />}
            </dl>
          </section>

          <ul aria-label="Flights">
            {entries.map((entry) => {
              const record = entry.linkedFlightId ? linked.get(entry.linkedFlightId) : undefined;
              const extras = [
                entry.aircraftType, entry.registration, entry.seat && `seat ${entry.seat}`, entry.notes,
              ].filter(Boolean).join(', ');
              const name = `${entry.flightNumber ?? 'flight'} on ${day(entry)}`;
              return (
                <li key={entry.id} className="flex items-start gap-2 border-b border-line/10 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-bold">{codeOf(entry.depIcao, airports)} → {codeOf(entry.arrIcao, airports)}</span>
                      <time dateTime={entry.date} className="figures shrink-0 text-[0.8125rem] text-muted">{day(entry)}</time>
                    </div>
                    <p className="truncate text-[0.8125rem] text-muted">
                      {entry.flightNumber && <span className="mr-2 text-ink/85">{entry.flightNumber}</span>}
                      {extras}
                    </p>
                  </div>
                  <div className="-mr-2 -mt-1 flex">
                    {record && <IconButton icon="play" size={16} label={`Replay ${name}`} className="h-8 w-8" onClick={() => replay(record)} />}
                    <IconButton
                      icon="close"
                      size={16}
                      label={`Delete ${name}`}
                      className="h-8 w-8"
                      onClick={() => void attempt(remove(entry.id), { text: `Deleted ${name}.`, removed: [entry] })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <Button
            variant="plain"
            className="-ml-3 mt-3"
            onClick={() => void attempt(reset(), {
              text: `Deleted ${entries.length === 1 ? 'your flight' : `all ${entries.length} flights`}.`,
              removed: entries,
            })}
          >
            Delete all flights
          </Button>
        </>
      )}
    </Drawer>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="figures">{value}</dd>
    </div>
  );
}

/** Rows show the passenger code where the airport is known, the stored ICAO code otherwise. */
function codeOf(icao: string | null, airports: Map<string, AirportRow>): string {
  return icao ? airportCode(icao, airports) : 'Unknown';
}

function download(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
