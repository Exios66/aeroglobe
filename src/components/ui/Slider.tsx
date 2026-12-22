import type { InputHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

export function Slider({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <input
      type="range"
      className={cn('h-6 w-full cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-45', className)}
      {...props}
    />
  );
}
