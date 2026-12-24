import { useEffect, useRef } from 'react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from '../ui/Icon';

export interface SearchOption {
  key: string;
  kind: 'flight' | 'route' | 'airport' | 'filter' | 'hint' | 'day';
  title: string;
  detail?: string;
  /** Short text on the right: a route, a count. */
  aside?: string;
  choose: () => void;
}

export interface SearchGroup {
  title: string;
  options: SearchOption[];
}

const ICONS: Record<SearchOption['kind'], IconName> = {
  flight: 'plane',
  route: 'tour',
  airport: 'place',
  filter: 'filters',
  hint: 'search',
  day: 'globe',
};

type SearchResultsProps = {
  /** Id of the listbox; options are `${id}-0`, `${id}-1` and so on, in order. */
  id: string;
  shown: boolean;
  groups: SearchGroup[];
  active: number;
  /** Shown above the options when the query itself found nothing. */
  emptyMessage: string | null;
  /** What to do about it. */
  emptyHint: string | null;
  onHover: (index: number) => void;
};

/** The search listbox. Focus never enters it: the field keeps focus and points at the active option. */
export function SearchResults({ id, shown, groups, active, emptyMessage, emptyHint, onHover }: SearchResultsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active >= 0) listRef.current?.querySelector(`[id="${id}-${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, active]);

  let index = -1;
  return (
    <div
      hidden={!shown}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        'surface scroll-area absolute inset-x-0 top-full z-50 mt-1.5 max-h-[min(32rem,calc(100dvh-10rem))] rounded-control border border-line/25 bg-panel/[0.97] py-1.5 shadow-2xl shadow-black/30',
        !shown && 'hidden',
      )}
    >
      {emptyMessage && (
        <div className="px-4 pb-2 pt-2.5">
          <p className="text-ink">{emptyMessage}</p>
          {emptyHint && <p className="mt-0.5 text-[0.8125rem] text-muted">{emptyHint}</p>}
        </div>
      )}
      <div ref={listRef} id={id} role="listbox" aria-label="Search results">
        {shown && groups.map((group) => {
          const titleId = `${id}-${group.title.replace(/\W+/g, '-')}`;
          return (
            <div key={group.title} role="group" aria-labelledby={titleId} className="py-1">
              <div id={titleId} className="px-4 pb-0.5 pt-1 text-xs text-muted">{group.title}</div>
              {group.options.map((option) => {
                index += 1;
                const own = index;
                return (
                  <div
                    key={option.key}
                    id={`${id}-${own}`}
                    role="option"
                    aria-selected={own === active}
                    onMouseMove={() => {
                      if (own !== active) onHover(own);
                    }}
                    onClick={option.choose}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-3 px-4 py-1.5',
                      own === active && 'bg-raised',
                    )}
                  >
                    <Icon
                      name={ICONS[option.kind]}
                      size={18}
                      className={cn('shrink-0', own === active ? 'text-accent' : 'text-muted')}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-ink">{option.title}</span>
                      {option.detail && <span className="block truncate text-xs text-muted">{option.detail}</span>}
                    </span>
                    {option.aside && <span className="figures shrink-0 text-[0.8125rem] text-ink">{option.aside}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
