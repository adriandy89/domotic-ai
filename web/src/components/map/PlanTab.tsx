import { Box, Image as ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sseService } from '../../lib/sse';
import type { Home } from '../../store/useHomesStore';
import { useHomeLayoutStore } from '../../store/useHomeLayoutStore';
import { SegmentedControl } from '../ui/segmented-control';
import { DerivedPlan } from './DerivedPlan';
import { HomeMap } from './HomeMap';

type PlanSource = 'image' | 'layout';

const sourceKey = (homeId: string) => `home-plan-source:${homeId}`;

/** The source chosen for this home, if any (and if storage works). */
function readSource(homeId: string): PlanSource | null {
  try {
    const value = localStorage.getItem(sourceKey(homeId));
    return value === 'image' || value === 'layout' ? value : null;
  } catch {
    return null;
  }
}

export interface PlanTabProps {
  home: Home;
  onOpen3D: () => void;
}

/**
 * The Plan tab: the image plan, or, once the home has a 3D layout, the plan
 * drawn from it. The choice is kept per home; a home with a layout and no
 * image starts on the drawn one.
 */
export function PlanTab({ home, onOpen3D }: PlanTabProps) {
  const { t } = useTranslation();
  const entry = useHomeLayoutStore((s) => s.layouts[home.id]);
  const fetchLayout = useHomeLayoutStore((s) => s.fetchLayout);
  const [chosen, setChosen] = useState<PlanSource | null>(() =>
    readSource(home.id),
  );

  // The layout, if any: reloaded on open (saves made while the tab was
  // closed were missed), then followed while it is open.
  useEffect(() => {
    void fetchLayout(home.id);
  }, [home.id, fetchLayout]);
  useEffect(
    () =>
      sseService.on('home.layout.updated', ({ homeId, version }) => {
        if (homeId === home.id) {
          useHomeLayoutStore.getState().invalidate(homeId, version);
        }
      }),
    [home.id],
  );

  const doc = entry?.data;
  const hasLayout = !!doc && doc.rooms.length > 0;
  const source: PlanSource = !hasLayout
    ? 'image'
    : (chosen ?? (home.image ? 'image' : 'layout'));

  const choose = (next: PlanSource) => {
    setChosen(next);
    try {
      localStorage.setItem(sourceKey(home.id), next);
    } catch {
      // Storage unavailable: the choice lasts for this visit.
    }
  };

  return (
    <div className="flex flex-col gap-3 lg:min-h-0 lg:flex-1">
      {hasLayout && (
        <SegmentedControl
          size="sm"
          className="self-start"
          aria-label={t('map.source.label')}
          value={source}
          onValueChange={choose}
          options={[
            {
              value: 'image',
              label: t('map.source.image'),
              icon: <ImageIcon className="h-4 w-4" aria-hidden="true" />,
            },
            {
              value: 'layout',
              label: t('map.source.layout'),
              icon: <Box className="h-4 w-4" aria-hidden="true" />,
            },
          ]}
        />
      )}
      {/* Fills what is left of the page (from lg up). */}
      <div className="flex flex-col lg:min-h-0 lg:flex-1">
        {source === 'layout' && doc ? (
          <DerivedPlan home={home} doc={doc} onOpen3D={onOpen3D} />
        ) : (
          <HomeMap home={home} />
        )}
      </div>
    </div>
  );
}
