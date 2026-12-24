import { useIsMobile } from '../../hooks/useMediaQuery';
import { useUiStore } from '../../store';
import { cn } from '../../utils/cn';
import { AboutIcon } from '../about/AboutIcon';
import { SearchBar } from '../search/SearchBar';
import { StatusLine } from './StatusLine';

/** The name, what is on screen, and search, over the part of the globe no panel covers. */
export function TopBar({ hideSearch = false }: { hideSearch?: boolean }) {
  const isMobile = useIsMobile();
  const open = useUiStore((state) => state.drawer === 'about');
  const toggleDrawer = useUiStore((state) => state.toggleDrawer);
  const setTourStep = useUiStore((state) => state.setTourStep);
  return (
    <header className="over-globe top-bar pointer-events-none absolute top-0 z-[25]">
      <div className="top-bar-grid">
        <div className="legible min-w-0 text-[0.8125rem] leading-snug max-md:text-xs">
          <div className="flex items-center justify-between">
            <h1 className="display text-[1.375rem] text-ink">AeroGlobe</h1>
            {isMobile && (
              <button
                type="button"
                aria-expanded={open}
                aria-controls="drawer-about"
                onClick={() => {
                  setTourStep(null);
                  toggleDrawer('about');
                }}
                className={cn('pointer-events-auto -my-2 -mr-2 flex h-11 items-center gap-1.5 px-2', open ? 'text-ink' : 'text-ink/80')}
              >
                <AboutIcon size={18} />
                About
              </button>
            )}
          </div>
          <div className="top-bar-status mt-1"><StatusLine /></div>
        </div>
        <div className={cn('top-bar-search pointer-events-auto', hideSearch && 'hidden')}><SearchBar /></div>
      </div>
    </header>
  );
}
