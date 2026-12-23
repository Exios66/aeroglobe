import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { dismissBoot } from './components/layout/boot';
import { Shell } from './components/layout/Shell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';

function Stopped() {
  // The opening screen may still be up, and nothing else is left to take it away.
  useEffect(dismissBoot, []);
  return (
    <p role="alert" className="grid h-dvh place-items-center px-6 text-center text-muted">
      AeroGlobe stopped working. Reload the page to start it again.
    </p>
  );
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary fallback={<Stopped />}>
        <Shell />
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
