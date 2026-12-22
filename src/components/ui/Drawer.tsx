import { useEffect, useId, type ReactNode } from 'react';
import { usePanelInert } from '../../hooks/usePanelInert';
import { useUiStore, type DrawerId } from '../../store';
import { cn } from '../../utils/cn';
import { ErrorBoundary } from './ErrorBoundary';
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

/** Keeps the keyboard's place when the control that had focus inside an open drawer goes away. */
export function focusDrawerHeading(id: DrawerId): void {
  document.querySelector<HTMLElement>(`#drawer-${id} h2`)?.focus({ preventScroll: true });
}

/**
 * The panel beside the rail; on phones, a sheet above the time dock. It stays mounted while closed
 * so filters and scroll position survive, and is `inert` so nothing inside can be reached.
 */
export function Drawer({ id, title, summary, actions, footer, children }: DrawerProps) {
  const open = useUiStore((state) => state.drawer === id);
  const setDrawer = useUiStore((state) => state.setDrawer);
  const inertRef = usePanelInert<HTMLElement>(!open);
  const titleId = useId();

  // However it is closed, focus that was inside goes back to the button that opens it.
  useEffect(() => {
    if (!open) return undefined;
    const panel = document.getElementById(`drawer-${id}`);
    focusDrawerHeading(id);
    return () => {
      if (panel?.contains(document.activeElement)) {
        document.querySelector<HTMLElement>(`[aria-controls="drawer-${id}"]`)?.focus();
      }
    };
  }, [open, id]);

  return (
    <aside
      ref={inertRef}
      id={`drawer-${id}`}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        setDrawer(null);
      }}
      className={cn(
        'side-drawer surface flex flex-col border-line/15 transition duration-200 ease-out',
        open
          ? 'visible translate-x-0 opacity-100 max-md:translate-y-0'
          : 'pointer-events-none invisible -translate-x-6 opacity-0 max-md:translate-x-0 max-md:translate-y-8',
      )}
    >
      <header className="flex shrink-0 items-start gap-2 px-5 pb-3 pt-5 max-md:pt-4">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} tabIndex={-1} className="display text-xl focus-visible:outline-none">{title}</h2>
          {summary && <div className="mt-1 text-[0.8125rem] text-muted">{summary}</div>}
        </div>
        {actions}
        <IconButton icon="close" label={`Close ${title.toLowerCase()}`} className="-mr-2 -mt-1.5" onClick={() => setDrawer(null)} />
      </header>
      <div className="scroll-area min-h-0 flex-1 scroll-pt-16 px-5 pb-6">
        <ErrorBoundary
          resetKey={open}
          fallback={<p role="alert" className="text-muted">This panel stopped working. Close it and open it again to retry.</p>}
        >
          {children}
        </ErrorBoundary>
      </div>
      {footer && <div className="shrink-0 border-t border-line/15 px-5 py-3">{footer}</div>}
    </aside>
  );
}
