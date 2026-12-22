import { sourceKind } from '../layout/describePicture';
import { useFeed } from '../layout/feed';

/** True when the traffic on the globe was generated: nothing about it may be called observed. */
export function useSimulated(): boolean {
  const { source, stale } = useFeed();
  return sourceKind(source, stale, null) === 'simulated';
}
