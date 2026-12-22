import { useGlobeApi } from '../../globe/globeApi';
import { IconButton } from '../ui/IconButton';

/** Camera buttons for people who do not drag and scroll. Absent when there is no globe to move. */
export function ViewControls() {
  const api = useGlobeApi((state) => state.api);
  if (!api) return null;
  return (
    <div role="group" aria-label="View" className="view-controls surface z-20 flex flex-col border-l border-t border-line/15">
      <IconButton icon="plus" label="Zoom in" onClick={() => api.zoom(0.6)} />
      <IconButton icon="minus" label="Zoom out" onClick={() => api.zoom(1 / 0.6)} />
      <IconButton icon="north" label="Turn north up" onClick={() => api.northUp()} />
      <button
        type="button"
        aria-label="Show the whole globe"
        title="Show the whole globe"
        onClick={() => api.home()}
        className="grid h-10 w-10 place-items-center rounded-control text-muted transition hover:bg-raised/70 hover:text-ink"
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="12" cy="12" r="8.5" />
          <ellipse cx="12" cy="12" rx="3.8" ry="8.5" />
          <path d="M3.5 12h17" />
        </svg>
      </button>
    </div>
  );
}
