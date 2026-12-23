import { cn } from '../../utils/cn';

type SegmentedProps<T extends string | number> = {
  label: string;
  /** Hide the visible label when the surroundings already say it. */
  labelHidden?: boolean;
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (value: T) => void;
  className?: string;
};

/** One choice from a few, all visible. Arrow keys move between options, as in any radio group. */
export function Segmented<T extends string | number>({
  label, labelHidden, value, options, onChange, className,
}: SegmentedProps<T>) {
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className={labelHidden ? 'sr-only' : 'mb-1.5 text-ink'}>{label}</legend>
      <div className="flex rounded-control border border-line/25 p-0.5">
        {options.map((option) => (
          <label
            key={option.value}
            title={option.title}
            className={cn(
              'relative flex min-h-8 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-[3px] px-2.5 text-[0.8125rem] transition',
              'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent',
              option.value === value ? 'bg-raised text-ink shadow-[inset_0_-2px_0_rgb(var(--accent))]' : 'text-muted hover:text-ink',
            )}
          >
            <input
              type="radio"
              className="absolute inset-0 cursor-pointer opacity-0"
              name={`segmented-${label}`}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
