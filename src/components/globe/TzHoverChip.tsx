import { useUiStore } from '../../store';

/** "UTC−3" for the zones of the open ocean, whose identifiers count the other way; places as they are. */
function zoneName(tzid: string): string {
  const [, sign, hours] = /^Etc\/GMT([+-])(\d+)$/.exec(tzid) ?? [];
  if (hours) return `UTC${sign === '+' ? '−' : '+'}${hours}`;
  return /^Etc\/(GMT|UTC)$/.test(tzid) ? 'UTC' : tzid.replaceAll('_', ' ');
}

/** Names the time zone under the pointer and the time there. Absent unless the overlay is on and hovered. */
export function TzHoverChip() {
  const tzHover = useUiStore((state) => state.tzHover);
  const tzOverlayOpen = useUiStore((state) => state.tzOverlayOpen);
  if (!tzOverlayOpen || !tzHover) return null;

  return (
    <div className="over-globe pointer-events-none absolute bottom-dock z-20 flex justify-center max-md:bottom-[calc(var(--phone-bars)+1.75rem)]">
      <p role="status" className="surface figures flex gap-3 border-x border-t border-line/15 px-4 py-2 text-[0.8125rem]">
        <span className="text-muted">{zoneName(tzHover.tzid)}</span>
        <span>{tzHover.local}</span>
      </p>
    </div>
  );
}
