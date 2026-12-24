import { useEffect, useRef, useState } from 'react';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { useShareCurrentView, type ShareResult } from '../../hooks/useShareLink';
import { useFilterStore, useUiStore, type DrawerId } from '../../store';
import { activeFilterCount } from '../../store/filterStore';
import { cn } from '../../utils/cn';
import { AboutIcon } from '../about/AboutIcon';
import { Icon, type IconName } from '../ui/Icon';
import { Mark } from './Mark';

export const REPOSITORY_URL = 'https://github.com/Exios66/aeroglobe';

const DRAWERS: { id: Exclude<DrawerId, 'about'>; label: string }[] = [
  { id: 'traffic', label: 'Traffic' },
  { id: 'filters', label: 'Filters' },
  { id: 'display', label: 'Display' },
  { id: 'logbook', label: 'Logbook' },
];

const SHARE_LABEL: Record<ShareResult | 'idle', string> = {
  idle: 'Share', copied: 'Copied', shared: 'Shared', cancelled: 'Share', failed: 'Not copied',
};

const ITEM = 'rail-item relative flex w-full shrink-0 flex-col items-center justify-center gap-1 py-2.5 text-[0.6875rem] leading-none transition '
  + 'focus-visible:-outline-offset-2 max-md:h-rail max-md:shrink max-md:py-0';

function RailItem({ icon, label, active }: { icon: IconName | 'about'; label: string; active?: boolean }) {
  return (
    <>
      {active && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-accent max-md:inset-x-0 max-md:bottom-auto max-md:h-0.5 max-md:w-auto" />}
      {icon === 'about' ? <AboutIcon size={22} /> : <Icon name={icon} size={22} />}
      <span>{label}</span>
    </>
  );
}

function ShareButton() {
  const share = useShareCurrentView();
  const [result, setResult] = useState<ShareResult | 'idle'>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onClick = async () => {
    const next = await share();
    setResult(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult('idle'), 2500);
  };
  const done = result === 'copied' || result === 'shared';
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      title="Copy a link to this moment and view"
      className={cn(ITEM, done ? 'text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink')}
    >
      <RailItem icon={done ? 'check' : 'share'} label={SHARE_LABEL[result]} />
      <span role="status" className="sr-only">
        {result === 'copied' && 'Link copied'}
        {result === 'failed' && 'The link could not be copied'}
      </span>
    </button>
  );
}

/** The main navigation: flush to the left edge, or a tab bar along the bottom on phones. */
export function Rail() {
  const drawer = useUiStore((state) => state.drawer);
  const toggleDrawer = useUiStore((state) => state.toggleDrawer);
  const touring = useUiStore((state) => state.tourStep !== null);
  const setTourStep = useUiStore((state) => state.setTourStep);
  const globeFailed = useUiStore((state) => state.globeFailed);
  const filterCount = useFilterStore(activeFilterCount);
  const isMobile = useIsMobile();

  const openDrawer = (id: DrawerId) => {
    if (touring) setTourStep(null);
    toggleDrawer(id);
  };

  return (
    <nav
      aria-label="Main"
      className={cn(
        'surface scroll-area absolute bottom-0 left-0 top-0 z-40 flex w-rail flex-col border-r border-line/15',
        'max-md:right-0 max-md:top-auto max-md:w-auto max-md:flex-row max-md:border-r-0 max-md:border-t max-md:pb-[env(safe-area-inset-bottom)]',
      )}
    >
      {!isMobile && <Mark className="rail-mark mx-auto my-4 shrink-0 text-ink" />}
      {DRAWERS.map(({ id, label }) => {
        const open = drawer === id;
        const count = id === 'filters' ? filterCount : 0;
        return (
          <button
            key={id}
            type="button"
            aria-label={count > 0 ? `${label}, ${count} active` : undefined}
            aria-expanded={open}
            aria-controls={`drawer-${id}`}
            onClick={() => openDrawer(id)}
            className={cn(ITEM, open ? 'bg-raised/70 text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink')}
          >
            <RailItem icon={id} label={label} active={open} />
            {count > 0 && (
              <span aria-hidden="true" className="figures absolute left-1/2 top-1 ml-2 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[0.625rem] font-bold text-on-accent">
                {count}
              </span>
            )}
          </button>
        );
      })}
      <div className="flex-1 max-md:hidden" />
      <button
        type="button"
        data-tour-trigger
        aria-pressed={touring}
        disabled={globeFailed}
        title={globeFailed ? 'The tour needs the globe' : undefined}
        onClick={() => setTourStep(touring ? null : 0)}
        className={cn(ITEM, 'disabled:cursor-not-allowed disabled:opacity-40', touring ? 'bg-raised/70 text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink')}
      >
        <RailItem icon="tour" label="Tour" active={touring} />
      </button>
      <ShareButton />
      {/* On phones, where the bar is full, the header holds About, and that panel links to the code. */}
      {!isMobile && (
        <>
          <button
            type="button"
            aria-expanded={drawer === 'about'}
            aria-controls="drawer-about"
            onClick={() => openDrawer('about')}
            className={cn(ITEM, drawer === 'about' ? 'bg-raised/70 text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink')}
          >
            <RailItem icon="about" label="About" active={drawer === 'about'} />
          </button>
          <a href={REPOSITORY_URL} target="_blank" rel="noreferrer" className={cn(ITEM, 'rail-code mb-2 text-muted hover:bg-raised/60 hover:text-ink')}>
            <RailItem icon="external" label="GitHub" />
          </a>
        </>
      )}
    </nav>
  );
}
