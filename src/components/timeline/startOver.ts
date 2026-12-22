import { openingTime } from '../../sim/insights';
import { useCatalogStore, useUiStore } from '../../store';
import { HOUR_MS, populatedHours } from './scale';

/**
 * Plays from the beginning: the first hour of a day with several, loading it if another is on the
 * globe, or the instant a single recording opens on.
 */
export function startOver(): void {
  const ui = useUiStore.getState();
  const { dayDate } = useCatalogStore.getState();
  const [first, ...later] = populatedHours(ui.dayHours);
  if (later.length && dayDate && first !== ui.loadedHour) {
    // Choosing an hour stops playback, so the pending seek says that it goes on.
    ui.setSelectedHour(first);
    ui.setPendingSeek({ time: new Date(Date.parse(`${dayDate}T00:00:00.000Z`) + first * HOUR_MS), playing: true });
  } else if (ui.timeWindow) {
    ui.seek(later.length ? ui.timeWindow.start : openingTime(ui.timeWindow));
    ui.setPlaybackPlaying(true);
  }
}
