import { useState } from 'react';
import type { AirlineRow } from '../../services/staticData';
import { TextField } from '../ui/TextField';
import { FacetList, type FacetOption } from './FacetList';

const SHOWN = 12;

type OperatorFilterProps = {
  counts: Map<string, number>;
  airlines: Map<string, AirlineRow>;
  selected: string[];
  onChange: (codes: string[]) => void;
  /** Aircraft whose callsign does not name an airline. */
  withoutOperator: number;
};

/** The largest operators in the loaded traffic, with a field to find any other. */
export function OperatorFilter({ counts, airlines, selected, onChange, withoutOperator }: OperatorFilterProps) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  // A chosen operator stays listed when other filters leave it with nothing.
  const codes = new Set([...counts.keys(), ...selected]);
  const all: FacetOption<string>[] = Array.from(codes, (code) => ({
    value: code,
    label: airlines.get(code)?.[2] ?? code,
    code: airlines.has(code) ? code : undefined,
    count: counts.get(code) ?? 0,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const matching = wanted
    ? all.filter(({ value, label }) => value.toLowerCase().startsWith(wanted) || label.toLowerCase().includes(wanted))
    : all;
  const top = matching.slice(0, SHOWN);
  const options = [...top, ...all.filter((option) => selected.includes(option.value) && !top.includes(option))];
  if (all.length === 0) return null;

  const hidden = matching.length - top.length;
  const notes = [
    wanted && matching.length === 0 ? `No operator matches “${query.trim()}”.` : '',
    hidden > 0 ? `${hidden.toLocaleString('en-US')} more ${wanted ? 'match' : 'operators; type a name or code to find one'}.` : '',
    !wanted && withoutOperator > 0 ? `${withoutOperator.toLocaleString('en-US')} aircraft have no airline callsign.` : '',
  ].filter(Boolean);

  return (
    <FacetList
      title="Operator"
      options={options}
      selected={selected}
      onChange={onChange}
      before={(
        <TextField
          label="Find an operator"
          labelHidden
          placeholder="Find an operator"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mb-2"
        />
      )}
      note={notes.join(' ')}
    />
  );
}
