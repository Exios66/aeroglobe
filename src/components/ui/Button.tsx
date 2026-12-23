import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** One primary action per surface; `plain` has no box until hovered. */
  variant?: 'primary' | 'secondary' | 'plain';
};

const VARIANTS = {
  primary: 'bg-accent font-bold text-on-accent hover:brightness-110',
  secondary: 'border border-line/25 text-ink hover:border-line/50 hover:bg-raised/60',
  plain: 'text-muted hover:bg-raised/60 hover:text-ink',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'secondary', type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex min-h-9 items-center justify-center gap-2 rounded-control px-3 text-[0.8125rem] transition',
        'aria-pressed:border-line/60 aria-pressed:bg-raised aria-pressed:text-ink',
        'disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent',
        VARIANTS[variant],
        variant === 'primary' && 'disabled:hover:bg-accent',
        className,
      )}
      {...props}
    />
  );
});
