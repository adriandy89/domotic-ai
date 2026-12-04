import { Box, TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { hasWebGL } from '../../lib/home3d/webgl';
import { planPermissions } from '../../lib/plan-permissions';
import { sseService } from '../../lib/sse';
import { useAssistantStore } from '../../store/useAssistantStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useHomeLayoutStore } from '../../store/useHomeLayoutStore';
import {
  isDirty,
  useLayoutEditorStore,
} from '../../store/useLayoutEditorStore';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Home3DEmptyState } from './Home3DEmptyState';
import { Home3DLoading, type Home3DTabProps } from './Home3DTab';

// three.js loads only once there is a home to draw.
const Home3DViewer = lazy(() => import('./Home3DViewer'));

/**
 * Loads the home's layout and shows, in order: no WebGL → a way to the
 * plan; load error → retry; no layout (and no drawing in progress) → the
 * empty state; else the viewer. While open, it follows saves made elsewhere
 * (SSE `home.layout.updated`). Managers get an editor session: its draft is
 * what the viewer draws, and it survives leaving the page within the app.
 */
export default function Home3DContent({ home, onOpenPlan }: Home3DTabProps) {
  const { t } = useTranslation();
  const entry = useHomeLayoutStore((s) => s.layouts[home.id]);
  const failed = useHomeLayoutStore((s) => s.failed[home.id] ?? false);
  const fetchLayout = useHomeLayoutStore((s) => s.fetchLayout);
  const role = useAuthStore((s) => s.user?.role);
  const { canEditPlan } = planPermissions(role);
  const session = useLayoutEditorStore((s) =>
    canEditPlan ? s.sessions[home.id] : undefined,
  );
  const dirty = isDirty(session);
  const suggestion = useAssistantStore((s) => {
    const turn = s.sessions[home.id];
    return turn && turn.phase !== 'idle' && turn.compare === 'after'
      ? turn.preview
      : null;
  });
  const hasEditor = !!session;
  const groundName = t('home3d.levels.ground');
  const [webgl] = useState(hasWebGL);

  // The editor follows the saved layout while it holds no changes.
  useEffect(() => {
    if (!canEditPlan || entry === undefined) return;
    const editor = useLayoutEditorStore.getState();
    if (editor.sessions[home.id]) editor.rebase(home.id, entry);
    else editor.open(home.id, entry, groundName);
  }, [canEditPlan, entry, home.id, groundName]);

  // The editor closed (the layout was reset): its conversation goes too.
  useEffect(() => {
    if (!hasEditor) useAssistantStore.getState().reset(home.id);
  }, [hasEditor, home.id]);

  // Unsaved changes: the browser asks before a reload or a closed tab.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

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
        const busy = store.saving[homeId] ?? false;
        const newer =
          held !== undefined && !busy && (held?.version ?? 0) < version;
        // Version 0: deleted (reset) elsewhere, while we held a layout.
        const deleted = version === 0 && !!held && !busy;
        store.invalidate(homeId, version);
        if (homeId !== home.id) return;
        if (deleted) {
          const draft = isDirty(
            useLayoutEditorStore.getState().sessions[homeId],
          );
          toast.info(
            t(draft ? 'home3d.edit.removedElsewhere' : 'home3d.resetElsewhere'),
          );
        } else if (newer) toast.info(t('home3d.updatedElsewhere'));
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

  const drawing = !!session && (session.mode !== 'view' || dirty);
  if (entry === null && !drawing) {
    return (
      <Home3DEmptyState
        home={home}
        onDraw={() => {
          const editor = useLayoutEditorStore.getState();
          editor.open(home.id, null, groundName);
          editor.setMode(home.id, 'build');
          editor.setTool(home.id, 'room');
        }}
        onDescribe={() => {
          const editor = useLayoutEditorStore.getState();
          editor.open(home.id, null, groundName);
          editor.setMode(home.id, 'assistant');
        }}
      />
    );
  }

  // The design assistant's suggestion, while shown, else the draft.
  const doc = session
    ? (suggestion ?? session.preview ?? session.doc)
    : entry?.data;
  if (!doc) return <Home3DLoading />;
  return (
    <Suspense fallback={<Home3DLoading />}>
      <Home3DViewer home={home} doc={doc} editable={canEditPlan} />
    </Suspense>
  );
}
