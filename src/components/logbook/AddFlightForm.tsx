import { useId, useRef, useState, type FormEvent } from 'react';
import { isValidIsoDay } from '../../logbook/csvImportExport';
import { useLogbookStore } from '../../logbook/logbookStore';
import { searchAirports } from '../../search/places';
import { useCatalogStore } from '../../store';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { airportOption, readAirport } from './airportInput';

const EMPTY = { date: '', flightNumber: '', from: '', to: '', aircraft: '', seat: '', notes: '' };
type Field = keyof typeof EMPTY;

/** Adds a flight by hand. Airports are stored as ICAO codes, whatever was typed. */
export function AddFlightForm({ onDone }: { onDone: (message: string | null) => void }) {
  const airports = useCatalogStore((state) => state.airports);
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failed, setFailed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();

  const field = (name: Field) => ({
    name,
    value: values[name],
    error: errors[name],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [name]: value }));
      setErrors((current) => ({ ...current, [name]: undefined }));
    },
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const from = readAirport(values.from, airports);
    const to = readAirport(values.to, airports);
    const found: Partial<Record<Field, string>> = {};
    if (!isValidIsoDay(values.date)) found.date = 'Enter the day you flew';
    if ('error' in from) found.from = from.error;
    if ('error' in to) found.to = to.error;
    if ('icao' in from && 'icao' in to && from.icao === to.icao) found.to = 'This is the same airport';
    setErrors(found);
    const firstWrong = (Object.keys(EMPTY) as Field[]).find((name) => found[name]);
    if (firstWrong || 'error' in from || 'error' in to) {
      formRef.current?.querySelector<HTMLInputElement>(`[name="${firstWrong}"]`)?.focus();
      return;
    }
    const text = (name: Field) => values[name].trim() || undefined;
    try {
      const entry = await useLogbookStore.getState().add({
        date: values.date,
        flightNumber: text('flightNumber')?.toUpperCase(),
        depIcao: from.icao,
        arrIcao: to.icao,
        aircraftType: text('aircraft'),
        seat: text('seat')?.toUpperCase(),
        notes: text('notes'),
      });
      onDone(`Added ${entry.flightNumber ?? 'your flight'}.`);
    } catch {
      setFailed(true);
    }
  };

  const suggestions = (name: 'from' | 'to') => (
    <datalist id={`${id}-${name}`}>
      {searchAirports(values[name], airports, 6).map((hit) => (
        <option key={hit.icao} value={airportOption(hit.code, hit.city, hit.name)}>{hit.name}</option>
      ))}
    </datalist>
  );

  return (
    <form ref={formRef} aria-label="Add a flight" noValidate onSubmit={(event) => void submit(event)} className="mb-5">
      <h3 className="mb-3 font-bold">Add a flight</h3>
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Date" type="date" autoFocus {...field('date')} />
        <TextField label="Flight number" placeholder="UA123" {...field('flightNumber')} />
        <TextField label="From" placeholder="Code or city" list={`${id}-from`} {...field('from')} />
        <TextField label="To" placeholder="Code or city" list={`${id}-to`} {...field('to')} />
        <TextField label="Aircraft" placeholder="A320" {...field('aircraft')} />
        <TextField label="Seat" placeholder="14A" {...field('seat')} />
        <TextField label="Notes" className="col-span-2" {...field('notes')} />
      </div>
      {suggestions('from')}
      {suggestions('to')}
      {failed && <p role="alert" className="mt-3 text-[0.8125rem] text-danger">The flight could not be saved. Try again.</p>}
      <div className="mt-4 flex gap-2">
        <Button type="submit" variant="primary">Save flight</Button>
        <Button variant="plain" onClick={() => onDone(null)}>Cancel</Button>
      </div>
    </form>
  );
}
