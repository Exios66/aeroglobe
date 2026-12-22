import { create } from 'zustand';
import { openingTime } from '../sim/insights';
import { useUiStore } from './uiStore';

/** Below this much recorded time between counts, too little has changed to count again. */
const MIN_STEP_S = 10;

/**
 * The instant the traffic is counted and filtered at, in Unix milliseconds. Placing 12,000 aircraft
 * takes many milliseconds, so while the clock runs this moves on about once a second. It is the
 * clock's exact time after a seek and whenever the clock stands still.
 */
export const useTrafficTime = create<{ time: number | null }>(() => ({ time: null }));

type Clock = ReturnType<typeof useUiStore.getState>;

function follow(clock: Clock, previous: Clock): void {
  const { time } = useTrafficTime.getState();
  // Until the clock reports, the panels describe the moment the recording is about to open on.
  const now = clock.playbackTime?.getTime() ?? (clock.timeWindow && openingTime(clock.timeWindow));
  const running = clock.playbackPlaying && clock.seekRequest === previous.seekRequest;
  const stepMs = Math.max(MIN_STEP_S, clock.playbackSpeed) * 1000;
  if (now === time || (running && now !== null && time !== null && Math.abs(now - time) < stepMs)) return;
  useTrafficTime.setState({ time: now });
}

useUiStore.subscribe(follow);
follow(useUiStore.getState(), useUiStore.getState());
