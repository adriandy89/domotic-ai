import { Box, TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { hasWebGL } from '../../lib/home3d/webgl';
import { sseService } from '../../lib/sse';
import { useHomeLayoutStore } from '../../store/useHomeLayoutStore';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Home3DEmptyState } from './Home3DEmptyState';
import { Home3DLoading, type Home3DTabProps } from './Home3DTab';

// three.js loads only once there is a home to draw.
const Home3DViewer = lazy(() => import('./Home3DViewer'));

/**
 * Loads the home's layout and shows, in order: no WebGL → a way to the
 * plan; load error → retry; no layout → the empty state; else the viewer.
 * While open, it follows saves made elsewhere (SSE `home.layout.updated`).
 */
export default function Home3DContent({ home, onOpenPlan }: Home3DTabProps) {
  const { t } = useTranslation();
  const entry = useHomeLayoutStore((s) => s.layouts[home.id]);
  const failed = useHomeLayoutStore((s) => s.failed[home.id] ?? false);
  const fetchLayout = useHomeLayoutStore((s) => s.fetchLayout);
  const [webgl] = useState(hasWebGL);

  // Always reload on open: saves made while the tab was closed were missed.
  useEffect(() => {
    void fetchLayout(home.id);
  }, [home.id, fetchLayout]);

  useEffect(
    () =>
      sseService.on('home.layout.updated', ({ homeId, version }) => {
        const store = useHomeLayoutStore.getState();
        const held = store.layouts[homeId];
        // Our own save holds that version already, or is about to (its event
        // can beat its reply): not news, no toast.
        const newer =
          held !== undefined &&
          !store.saving[homeId] &&
          (held?.version ?? 0) < version;
        store.invalidate(homeId, version);
        if (newer && homeId === home.id)
          toast.info(t('home3d.updatedElsewhere'));
      }),
    [home.id, t],
  );

  if (!webgl) {
    return (
      <EmptyState
        icon={Box}
        title={t('home3d.noWebgl.title')}
        description={t('home3d.noWebgl.description')}
        action={
          <Button variant="outline" onClick={onOpenPlan}>
            {t('home3d.noWebgl.toPlan')}
          </Button>
        }
      />
    );
  }

  if (entry === undefined) {
    if (!failed) return <Home3DLoading />;
    return (
      <EmptyState
        icon={TriangleAlert}
        title={t('home3d.loadFailed')}
        action={
          <Button variant="outline" onClick={() => void fetchLayout(home.id)}>
            {t('home3d.retry')}
          </Button>
        }
      />
    );
  }

  if (entry === null) return <Home3DEmptyState home={home} />;

  return (
    <Suspense fallback={<Home3DLoading />}>
      <Home3DViewer home={home} doc={entry.data} />
    </Suspense>
  );
}
