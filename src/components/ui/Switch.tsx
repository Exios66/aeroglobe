import { useId } from 'react';
import { cn } from '../../utils/cn';

type SwitchProps = {
  label: string;
  /** One plain sentence, only when the label alone is not enough. */
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

/** A labelled on/off row; the whole row is the target. */
export function Switch({ label, hint, checked, disabled, onChange }: SwitchProps) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex w-full items-center justify-between gap-4 py-2 text-left disabled:opacity-45"
    >
      <span className="min-w-0">
        <span id={`${id}-label`} className="block text-ink">{label}</span>
        {hint && <span id={`${id}-hint`} className="block text-xs text-muted">{hint}</span>}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'relative h-6 w-10 shrink-0 rounded-full border transition',
          checked ? 'border-accent bg-accent' : 'border-line/40 bg-transparent group-hover:border-line/70',
        )}
      >
        <span
          className={cn(
            'absolute left-[3px] top-1/2 h-4 w-4 -translate-y-1/2 rounded-full transition-transform',
            checked ? 'translate-x-4 bg-on-accent' : 'bg-muted',
          )}
        />
      </span>
    </button>
  );
}
