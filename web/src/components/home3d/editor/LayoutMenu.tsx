import { Ellipsis, History, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { saveErrorMessage } from '../../../lib/home3d/messages';
import {
  useHomeLayoutStore,
  type LayoutRevision,
} from '../../../store/useHomeLayoutStore';
import {
  useLayoutEditorStore,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import { Badge } from '../../ui/badge';
import { Button } from '../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/dialog';
import { DropdownMenu, DropdownMenuItem } from '../../ui/dropdown-menu';

const SOURCES = ['manual', 'template', 'assistant', 'restore'] as const;
const isSource = (s: string): s is (typeof SOURCES)[number] =>
  (SOURCES as readonly string[]).includes(s);

/**
 * The editor's "more" menu: the history of saved versions (restore one as
 * unsaved changes) and resetting the whole 3D view (deleted for everyone).
 */
export function LayoutMenu({
  homeId,
  session,
  disabled = false,
}: {
  homeId: string;
  session: EditorSession;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const saved = session.base.version > 0;

  return (
    <>
      <DropdownMenu
        aria-label={t('home3d.edit.more')}
        trigger={
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={t('home3d.edit.more')}
            title={t('home3d.edit.more')}
            disabled={session.saving || disabled}
          >
            <Ellipsis className="h-4 w-4" aria-hidden="true" />
          </Button>
        }
      >
        <DropdownMenuItem
          disabled={!saved}
          onSelect={() => setHistoryOpen(true)}
        >
          <History className="h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.history.open')}
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => setResetOpen(true)}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.reset.open')}
        </DropdownMenuItem>
      </DropdownMenu>
      {historyOpen && (
        <HistoryDialog
          homeId={homeId}
          current={session.base.version}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      <ResetDialog
        open={resetOpen}
        homeId={homeId}
        session={session}
        onClose={() => setResetOpen(false)}
      />
    </>
  );
}

function HistoryDialog({
  homeId,
  current,
  onClose,
}: {
  homeId: string;
  current: number;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [revisions, setRevisions] = useState<
    LayoutRevision[] | 'loading' | 'failed'
  >('loading');
  const [busy, setBusy] = useState<number | null>(null);
  // Closed while a version was loading: it must not land in the draft.
  const open = useRef(true);
  useEffect(
    () => () => {
      open.current = false;
    },
    [],
  );

  useEffect(() => {
    let live = true;
    void useHomeLayoutStore
      .getState()
      .fetchRevisions(homeId)
      .then((list) => {
        if (live) setRevisions(list ?? 'failed');
      });
    return () => {
      live = false;
    };
  }, [homeId]);

  const date = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : date.format(d);
  };

  const restore = async (version: number) => {
    setBusy(version);
    const doc = await useHomeLayoutStore
      .getState()
      .fetchRevision(homeId, version);
    if (!open.current) return;
    setBusy(null);
    if (!doc) {
      toast.error(t('home3d.edit.history.restoreFailed'));
      return;
    }
    useLayoutEditorStore.getState().restore(homeId, doc);
    toast.success(t('home3d.edit.history.restored', { version }));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('home3d.edit.history.title')}</DialogTitle>
          <DialogDescription>
            {t('home3d.edit.history.description')}
          </DialogDescription>
        </DialogHeader>
        {revisions === 'loading' ? (
          <p className="text-sm text-muted-foreground" role="status">
            {t('home3d.loading')}
          </p>
        ) : revisions === 'failed' ? (
          <p className="text-sm text-destructive" role="alert">
            {t('home3d.edit.history.loadFailed')}
          </p>
        ) : revisions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('home3d.edit.history.empty')}
          </p>
        ) : (
          <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {revisions.map((r) => (
              <li
                key={r.version}
                className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {t('home3d.edit.history.version', { version: r.version })}
                    {isSource(r.source) && (
                      <Badge variant="secondary">
                        {t(`home3d.edit.history.sources.${r.source}`)}
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {t('home3d.edit.history.by', {
                      date: when(r.created_at),
                      author: r.author ?? t('home3d.edit.history.someone'),
                    })}
                  </p>
                </div>
                {r.version === current ? (
                  <Badge variant="outline">
                    {t('home3d.edit.history.current')}
                  </Badge>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void restore(r.version)}
                  >
                    {t('home3d.edit.history.restore')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('home3d.edit.history.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetDialog({
  open,
  homeId,
  session,
  onClose,
}: {
  open: boolean;
  homeId: string;
  session: EditorSession;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const reset = async () => {
    const editor = useLayoutEditorStore.getState();
    // Never saved: only the draft goes.
    if (session.base.version === 0) {
      editor.close(homeId);
      onClose();
      return;
    }
    setBusy(true);
    const res = await useHomeLayoutStore
      .getState()
      .deleteLayout(homeId, session.base.version);
    setBusy(false);
    if (!res.ok) {
      const message = saveErrorMessage(t, res.error);
      if (message) toast.error(message);
      return;
    }
    editor.close(homeId);
    onClose();
    toast.success(t('home3d.edit.reset.done'));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('home3d.edit.reset.title')}</DialogTitle>
          <DialogDescription>
            {t('home3d.edit.reset.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('home3d.edit.reset.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void reset()}
          >
            {t('home3d.edit.reset.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
