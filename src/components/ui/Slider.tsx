import type { InputHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

/** Shared thumb: a 20 px disc with a ring in the panel colour, in both browser dialects. */
export const THUMB = cn(
  '[&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
  '[&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-panel [&::-webkit-slider-thumb]:bg-ink',
  '[&::-webkit-slider-thumb]:shadow-[0_0_0_1.5px_rgb(var(--ink))]',
  '[&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px]',
  '[&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-panel [&::-moz-range-thumb]:bg-ink [&::-moz-range-thumb]:shadow-[0_0_0_1.5px_rgb(var(--ink))]',
);

export function Slider({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <input
      type="range"
      className={cn(
        'h-8 w-full cursor-pointer appearance-none rounded-control bg-transparent disabled:cursor-not-allowed disabled:opacity-45',
        '[&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-line/35',
        '[&::-moz-range-track]:h-[3px] [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-line/35',
        '[&::-webkit-slider-thumb]:-mt-[8.5px]',
        THUMB,
        className,
      )}
      {...props}
    />
  );
}
