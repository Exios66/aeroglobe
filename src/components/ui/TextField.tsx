import { forwardRef, useId, type InputHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  /** Hide the visible label when the surroundings already say it. */
  labelHidden?: boolean;
  /** Shown under the field and announced with it. */
  error?: string;
};

/** A labelled text input with room for one line of help when the value is not usable. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, labelHidden, error, className, id, ...props },
  ref,
) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={inputId} className={labelHidden ? 'sr-only' : 'mb-1 block text-[0.8125rem] text-muted'}>{label}</label>
      <input
        ref={ref}
        id={inputId}
        type="text"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
        className={cn(
          'h-9 w-full rounded-control border bg-transparent px-2.5 text-ink transition placeholder:text-muted max-md:h-11 max-md:text-base',
          error ? 'border-danger' : 'border-line/25 hover:border-line/45',
        )}
        {...props}
      />
      {error && <p id={`${inputId}-error`} className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
});
