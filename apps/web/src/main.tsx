import { Button, Toaster, TooltipProvider } from '@talentflow/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Component, StrictMode, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router';
import { AppRoutes } from './app/routes';
import { store, useAppSelector } from './app/store';
import { ApiError } from './lib/api';
import './styles.css';

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // Trying again helps with outages, never with "not allowed" or "not found".
      retry: (count, e) => count < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500),
    },
  },
});
// Decided at build time, so the unused provider is left out of the bundle.
const AuthProvider =
  import.meta.env.VITE_AUTH_MODE === 'clerk'
    ? lazy(async () => ({ default: (await import('./lib/auth-clerk')).ClerkAuthProvider }))
    : lazy(async () => ({ default: (await import('./lib/auth-dev')).DevAuthProvider }));

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto grid max-w-prose justify-items-start gap-3 px-6 pt-24">
        <h1 className="text-2xl font-bold">This page stopped working</h1>
        <p className="text-muted">Your saved work is safe. Reload to continue.</p>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </main>
    );
  }
}
const Toasts = () => <Toaster position="bottom-right" theme={useAppSelector((s) => s.ui.theme)} closeButton />;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Provider store={store}>
        <QueryClientProvider client={client}>
          <BrowserRouter>
            <TooltipProvider delayDuration={300}>
              <Suspense fallback={null}>
                <AuthProvider>
                  <AppRoutes />
                </AuthProvider>
              </Suspense>
              <Toasts />
            </TooltipProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </Provider>
    </ErrorBoundary>
  </StrictMode>,
);
