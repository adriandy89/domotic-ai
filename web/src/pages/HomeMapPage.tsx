import { ArrowLeft, Box, Map as MapIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Home3DTab } from '../components/home3d/Home3DTab';
import { PageFullscreenButton } from '../components/layout/PageFullscreenButton';
import { PlanTab } from '../components/map/PlanTab';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs';
import { usePageFullscreen } from '../hooks/usePageFullscreen';
import { useHomesStore } from '../store/useHomesStore';
import { usePageChromeStore } from '../store/usePageChromeStore';

type HomeView = 'plan' | '3d';

/** `?view=` to a tab; anything unknown shows the plan. */
const readView = (value: string | null): HomeView =>
  value === '3d' ? '3d' : 'plan';

export default function HomeMapPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { homes, isLoading: isLoadingHomes } = useHomesStore();
  usePageFullscreen();
  const immersive = usePageChromeStore((s) => s.immersive);

  // Data is already fetched on auth, SSE handles real-time updates
  const home = id ? homes[id] : undefined;
  const view = readView(params.get('view'));

  const setView = (next: string) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set('view', readView(next));
        return out;
      },
      { replace: true },
    );

  if (isLoadingHomes && !home) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="aspect-[5/3] w-full rounded-xl" />
      </div>
    );
  }

  if (!home) {
    return (
      <EmptyState
        title={t('map.notFound')}
        action={
          <Button onClick={() => navigate('/homes')}>
            {t('map.backToHomes')}
          </Button>
        }
      />
    );
  }

  // From lg up the page takes the window's height and the open tab the
  // rest: the plan or the house fits the screen, nothing scrolls.
  return (
    <div className="flex flex-col gap-4 lg:h-[var(--page-fill-h)]">
      {/* Full screen keeps only the house: no title, no way back. */}
      {!immersive && (
        <div className="flex items-start gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="mt-0.5 shrink-0"
            onClick={() => navigate('/homes')}
            aria-label={t('map.backToHomes')}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl">
              {home.name}
            </h1>
            {home.description && (
              <p className="text-sm text-muted-foreground">
                {home.description}
              </p>
            )}
          </div>
          <div className="mt-0.5 shrink-0">
            <PageFullscreenButton />
          </div>
        </div>
      )}

      <Tabs
        value={view}
        onValueChange={setView}
        className="flex flex-col gap-4 lg:min-h-0 lg:flex-1"
      >
        <div className="flex items-center gap-2">
          <TabsList aria-label={t('map.tabs.label')}>
            <TabsTrigger value="plan" className="gap-1.5">
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              {t('map.tabs.plan')}
            </TabsTrigger>
            <TabsTrigger value="3d" className="gap-1.5">
              <Box className="h-4 w-4" aria-hidden="true" />
              {t('map.tabs.threeD')}
            </TabsTrigger>
          </TabsList>
          {immersive && (
            <div className="ml-auto shrink-0">
              <PageFullscreenButton />
            </div>
          )}
        </div>
        <TabsContent
          value="plan"
          className="mt-0 flex flex-col lg:min-h-0 lg:flex-1"
        >
          <PlanTab key={home.id} home={home} onOpen3D={() => setView('3d')} />
        </TabsContent>
        <TabsContent
          value="3d"
          className="mt-0 flex flex-col lg:min-h-0 lg:flex-1"
        >
          <Home3DTab home={home} onOpenPlan={() => setView('plan')} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
