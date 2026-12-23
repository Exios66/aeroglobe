import { useIsMobile } from '../../hooks/useMediaQuery';
import { cn } from '../../utils/cn';
import { SearchBar } from '../search/SearchBar';
import { Icon } from '../ui/Icon';
import { REPOSITORY_URL } from './Rail';
import { StatusLine } from './StatusLine';

/** The name, what is on screen, and search, over the part of the globe no panel covers. */
export function TopBar({ hideSearch = false }: { hideSearch?: boolean }) {
  const isMobile = useIsMobile();
  return (
    <header className="over-globe top-bar pointer-events-none absolute top-0 z-[25]">
      <div className="top-bar-grid">
        <div className="legible min-w-0 text-[0.8125rem] leading-snug max-md:text-xs">
          <div className="flex items-center justify-between">
            <h1 className="display text-[1.375rem] text-ink">AeroGlobe</h1>
            {isMobile && (
              <a
                href={REPOSITORY_URL}
                target="_blank"
                rel="noreferrer"
                aria-label="Source code on GitHub"
                className="pointer-events-auto -my-2 -mr-2 grid h-11 w-11 place-items-center text-muted"
              >
                <Icon name="external" />
              </a>
            )}
          </div>
          <div className="top-bar-status mt-1"><StatusLine /></div>
        </div>
        <div className={cn('top-bar-search pointer-events-auto', hideSearch && 'hidden')}><SearchBar /></div>
      </div>
    </header>
  );
}
