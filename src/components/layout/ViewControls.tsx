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
      <IconButton icon="globe" label="Show the whole globe" onClick={() => api.home()} />
    </div>
  );
}
