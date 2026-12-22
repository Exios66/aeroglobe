import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

type ToggleProps = ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean };

/** A small on/off chip for picking several values from a set. */
export function Toggle({ active = false, className, ...props }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        'inline-flex min-h-8 items-center gap-1.5 rounded-control border px-2.5 text-[0.8125rem] transition',
        active ? 'border-accent bg-accent/15 text-ink' : 'border-line/20 text-muted hover:border-line/50 hover:text-ink',
        className,
      )}
      {...props}
    />
  );
}
