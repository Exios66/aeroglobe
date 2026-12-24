import { useUiStore } from '../../store';

/** Opens the About panel from anywhere. A running tour ends first, since starting or moving one closes panels. */
export function openAbout(): void {
  const { tourStep, setTourStep, setDrawer } = useUiStore.getState();
  if (tourStep !== null) setTourStep(null);
  setDrawer('about');
}
