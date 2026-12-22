import { createContext, useContext, useMemo, type PropsWithChildren } from 'react';
import { useFlightData } from '../../hooks/useFlightData';

/** Where the traffic comes from and how its loading is going. */
export interface Feed {
  source: string | null;
  stale: boolean;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
}

const FeedContext = createContext<Feed>({ source: null, stale: false, isLoading: true, error: null, retry: () => undefined });

/**
 * Runs data loading for everything beneath it. The loading hook follows the playback clock, so
 * keeping it here means a clock tick does not re-render the panels.
 */
export function FeedProvider({ children }: PropsWithChildren) {
  const { source, stale, isLoading, error, retry } = useFlightData();
  const feed = useMemo(() => ({ source, stale, isLoading, error, retry }), [source, stale, isLoading, error, retry]);
  return <FeedContext.Provider value={feed}>{children}</FeedContext.Provider>;
}

export const FeedValue = FeedContext.Provider;
export const useFeed = () => useContext(FeedContext);
