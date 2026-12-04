import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { Home } from '../../store/useHomesStore';
import { ErrorBoundary } from '../ErrorBoundary';
import { Skeleton } from '../ui/skeleton';

// Everything 3D (engine, three.js) loads only when this tab opens.
const Home3DContent = lazy(() => import('./Home3DContent'));

export interface Home3DTabProps {
  home: Home;
  /** Switches the page to the 2D floor plan (fallback without WebGL). */
  onOpenPlan: () => void;
}

/** While the 3D code or the layout loads. */
export function Home3DLoading() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t('home3d.loading')}</span>
      <Skeleton className="aspect-[5/3] w-full rounded-xl" />
    </div>
  );
}

/**
 * The 3D tab of a home. Kept tiny: it only lazy-loads the real view, so the
 * main bundle does not grow with three.js or the layout engine.
 */
export function Home3DTab({ home, onOpenPlan }: Home3DTabProps) {
  return (
    <ErrorBoundary resetKey={home.id}>
      <Suspense fallback={<Home3DLoading />}>
        <Home3DContent home={home} onOpenPlan={onOpenPlan} />
      </Suspense>
    </ErrorBoundary>
  );
}
