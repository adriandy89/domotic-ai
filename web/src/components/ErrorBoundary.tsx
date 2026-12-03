import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** When this changes (e.g. the route), a previous error is cleared. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
  resetKey: unknown;
}

/**
 * Keeps a render error in one page from blanking the whole app (React
 * unmounts the tree on an uncaught render error). Shows a recoverable
 * fallback instead; navigating elsewhere clears it.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return <ErrorFallback onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="mx-auto mt-12 flex max-w-md flex-col items-center gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center"
    >
      <div className="rounded-full bg-destructive/10 p-3 text-destructive">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-foreground">
          {t('common.errorBoundary.title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('common.errorBoundary.description')}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onRetry} className="gap-2">
          <RotateCcw className="h-4 w-4" />
          {t('common.errorBoundary.retry')}
        </Button>
        {/* Full navigation: works even if the router itself is what failed. */}
        <Button
          variant="outline"
          className="gap-2"
          onClick={() => window.location.assign('/')}
        >
          <Home className="h-4 w-4" />
          {t('common.errorBoundary.home')}
        </Button>
      </div>
    </div>
  );
}
