import { useId, type ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { Icon } from '../ui/Icon';

export interface FacetOption<T extends string> {
  value: T;
  label: string;
  /** A short code beside the label, such as an airline's. */
  code?: string;
  count: number;
}

type FacetListProps<T extends string> = {
  title: string;
  options: FacetOption<T>[];
  selected: T[];
  onChange: (selected: T[]) => void;
  /** Between the title and the options: a search field. */
  before?: ReactNode;
  /** After the options: what they leave out. */
  note?: ReactNode;
};

/** Values to choose from, each with how many aircraft it has, drawn as a bar behind the row. */
export function FacetList<T extends string>({ title, options, selected, onChange, before, note }: FacetListProps<T>) {
  const titleId = useId();
  const largest = Math.max(1, ...options.map((option) => option.count));
  return (
    <section aria-labelledby={titleId} className="border-t border-line/15 py-5">
      <h3 id={titleId} className="mb-2 font-bold">{title}</h3>
      {before}
      <ul className="-mx-2 space-y-0.5">
        {options.map(({ value, label, code, count }) => {
          const on = selected.includes(value);
          return (
            <li key={value}>
              <button
                type="button"
                aria-pressed={on}
                disabled={count === 0 && !on}
                onClick={() => onChange(on ? selected.filter((item) => item !== value) : [...selected, value])}
                className={cn(
                  'group relative flex min-h-9 w-full items-center gap-2.5 overflow-hidden rounded-control px-2 text-left transition',
                  'disabled:cursor-default disabled:opacity-45',
                  on ? 'text-ink' : 'text-ink/90 enabled:hover:text-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute inset-y-0.5 left-0 rounded-control transition-[width] duration-300',
                    on ? 'bg-accent/20' : 'bg-raised/70 group-enabled:group-hover:bg-raised',
                  )}
                  style={{ width: count ? `max(4px, ${(count / largest) * 100}%)` : 0 }}
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative grid h-4 w-4 shrink-0 place-items-center rounded-[3px] border',
                    on ? 'border-accent bg-accent text-on-accent' : 'border-muted/70 bg-panel/60',
                  )}
                >
                  {on && <Icon name="check" size={14} />}
                </span>
                <span className="relative min-w-0 flex-1 truncate">
                  {label}
                  {code && <span className="ml-2 text-xs text-muted">{code}</span>}
                </span>
                <span className="figures relative text-[0.8125rem] text-muted">{count.toLocaleString('en-US')}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </section>
  );
}
