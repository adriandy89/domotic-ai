import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useEffect, useId, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils';
import { usePageChromeStore } from '../../store/usePageChromeStore';
import { Tooltip } from '../ui/tooltip';

interface SidePanelLayoutProps {
  /** The plan or the 3D scene. */
  children: ReactNode;
  /** What the side panel holds (devices, details, a room, the tools). */
  panel: ReactNode;
  /**
   * Changes to a new value when the panel's content is asked for (a
   * device's details, a room, an editing mode): a folded panel unfolds.
   */
  reveal?: string | null;
  panelRef?: Ref<HTMLElement>;
}

/**
 * A home view with its side panel on the right. From `lg` up, a handle on
 * the panel's edge folds it to a thin rail so the view takes the width;
 * the choice is remembered on this device. Also from `lg` up, the layout
 * fills its (flex column) parent: the view takes the height left and the
 * panel scrolls inside it. Below `lg` the panel sits under the view and
 * never folds.
 */
export function SidePanelLayout({
  children,
  panel,
  reveal,
  panelRef,
}: SidePanelLayoutProps) {
  const { t } = useTranslation();
  const collapsed = usePageChromeStore((s) => s.sidePanelCollapsed);
  const panelId = useId();
  const label = collapsed ? t('map.panel.expand') : t('map.panel.collapse');

  useEffect(() => {
    if (reveal) usePageChromeStore.getState().setSidePanelCollapsed(false);
  }, [reveal]);

  return (
    <div
      className={cn(
        'grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]',
        collapsed
          ? 'lg:grid-cols-[minmax(0,1fr)_2.5rem]'
          : 'lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]',
      )}
    >
      {children}
      <div className="relative lg:h-full lg:min-h-0">
        {/* One button in both states, so focus stays on it. */}
        <Tooltip content={label} side="left">
          <button
            type="button"
            aria-label={label}
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={() =>
              usePageChromeStore.getState().setSidePanelCollapsed(!collapsed)
            }
            className={cn(
              'hidden items-center justify-center border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:flex',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              collapsed
                ? 'h-28 w-10 rounded-xl bg-card/40'
                : 'absolute -left-4 top-3 z-10 h-7 w-7 rounded-full bg-background shadow-sm',
            )}
          >
            {collapsed ? (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </Tooltip>
        <aside
          id={panelId}
          ref={panelRef}
          className={cn(
            // Positioned, so what is absolute inside (sr-only labels…)
            // scrolls with it instead of stretching the page. Room at the
            // end: the floating chat button never hides the last row.
            'relative rounded-xl border border-border bg-card/40 p-3 lg:h-full lg:overflow-y-auto lg:pb-20',
            collapsed && 'lg:hidden',
          )}
        >
          {panel}
        </aside>
      </div>
    </div>
  );
}
