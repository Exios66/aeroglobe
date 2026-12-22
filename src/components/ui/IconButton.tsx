import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: IconName;
  /** Accessible name, also shown as the native tooltip. */
  label: string;
  size?: number;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 20, className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-grid h-10 w-10 shrink-0 place-items-center rounded-control text-muted transition hover:bg-raised/70 hover:text-ink',
        'aria-pressed:bg-raised aria-pressed:text-ink aria-pressed:shadow-[inset_0_-2px_0_rgb(var(--accent))] disabled:cursor-not-allowed disabled:opacity-40',
        className,
      )}
      {...props}
    >
      <Icon name={icon} size={size} />
    </button>
  );
});
