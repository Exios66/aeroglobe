import { useEffect, useId, useRef, type ReactNode } from 'react';
import { usePanelInert } from '../../hooks/usePanelInert';
import { useUiStore, type DrawerId } from '../../store';
import { cn } from '../../utils/cn';
import { IconButton } from './IconButton';

type DrawerProps = {
  id: DrawerId;
  title: string;
  /** Sits under the title: a count, a status, a sentence. */
  summary?: ReactNode;
  /** Extra controls in the header, left of Close. */
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
};

/**
 * The panel beside the rail; on phones, a sheet above the tab bar. It stays mounted while closed
 * so filters and scroll position survive, and is `inert` so nothing inside can be reached.
 */
export function Drawer({ id, title, summary, actions, footer, children }: DrawerProps) {
  const open = useUiStore((state) => state.drawer === id);
  const setDrawer = useUiStore((state) => state.setDrawer);
  const inertRef = usePanelInert<HTMLElement>(!open);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) headingRef.current?.focus({ preventScroll: true });
  }, [open]);

  return (
    <aside
      ref={inertRef}
      id={`drawer-${id}`}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        setDrawer(null);
        document.querySelector<HTMLElement>(`[aria-controls="drawer-${id}"]`)?.focus();
      }}
      className={cn(
        'surface absolute z-30 flex flex-col border-line/15 transition duration-200 ease-out',
        'bottom-dock left-rail top-0 w-[22rem] border-r',
        'max-md:inset-x-0 max-md:bottom-[calc(var(--rail)+env(safe-area-inset-bottom))] max-md:top-auto max-md:h-[min(62dvh,34rem)] max-md:w-auto max-md:border-r-0 max-md:border-t',
        open
          ? 'visible translate-x-0 opacity-100 max-md:translate-y-0'
          : 'pointer-events-none invisible -translate-x-6 opacity-0 max-md:translate-x-0 max-md:translate-y-8',
      )}
    >
      <header className="flex shrink-0 items-start gap-2 px-5 pb-3 pt-5 max-md:pt-4">
        <div className="min-w-0 flex-1">
          <h2 ref={headingRef} id={titleId} tabIndex={-1} className="display text-xl outline-none">{title}</h2>
          {summary && <div className="mt-1 text-[0.8125rem] text-muted">{summary}</div>}
        </div>
        {actions}
        <IconButton icon="close" label={`Close ${title.toLowerCase()}`} className="-mr-2 -mt-1.5" onClick={() => setDrawer(null)} />
      </header>
      <div className="scroll-area min-h-0 flex-1 px-5 pb-6">{children}</div>
      {footer && <div className="shrink-0 border-t border-line/15 px-5 py-3">{footer}</div>}
    </aside>
  );
}
