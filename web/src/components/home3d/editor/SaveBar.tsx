import { Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { saveErrorMessage } from '../../../lib/home3d/messages';
import { useDevicesStore } from '../../../store/useDevicesStore';
import {
  isDirty,
  useLayoutEditorStore,
  type EditorSaveResult,
} from '../../../store/useLayoutEditorStore';
import { Button } from '../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/dialog';
import { LayoutMenu } from './LayoutMenu';

/**
 * Undo, redo, history and reset, discard and save of the 3D editor, with
 * the "someone saved first" dialog. Saving drops placements of devices that
 * left the home.
 */
export function SaveBar({
  homeId,
  locked = false,
}: {
  homeId: string;
  /** The design assistant is working or its suggestion awaits review. */
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const session = useLayoutEditorStore((s) => s.sessions[homeId]);
  const editor = useLayoutEditorStore.getState;
  const deviceIds = useDevicesStore((s) => s.devicesByHome[homeId]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  if (!session) return null;
  const dirty = isDirty(session);

  const report = (res: EditorSaveResult | null) => {
    if (!res) return;
    if (res.ok) {
      toast.success(t('home3d.edit.savedToast'));
      if (res.dropped > 0)
        toast.info(t('home3d.edit.dropped', { count: res.dropped }));
      return;
    }
    if (res.error.kind === 'conflict') return; // The dialog says it.
    const message = saveErrorMessage(t, res.error);
    if (message) toast.error(message);
  };

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card/60 px-3 py-2"
      role="toolbar"
      aria-label={t('home3d.edit.save')}
    >
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {dirty ? t('home3d.edit.unsaved') : t('home3d.edit.saved')}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('home3d.edit.undo')}
          title={t('home3d.edit.undo')}
          disabled={session.past.length === 0 || session.saving || locked}
          onClick={() => editor().undo(homeId)}
        >
          <Undo2 className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('home3d.edit.redo')}
          title={t('home3d.edit.redo')}
          disabled={session.future.length === 0 || session.saving || locked}
          onClick={() => editor().redo(homeId)}
        >
          <Redo2 className="h-4 w-4" aria-hidden="true" />
        </Button>
        <LayoutMenu homeId={homeId} session={session} disabled={locked} />
        <Button
          variant="outline"
          size="sm"
          disabled={!dirty || session.saving || locked}
          onClick={() => setConfirmDiscard(true)}
        >
          {t('home3d.edit.discard')}
        </Button>
        <Button
          size="sm"
          disabled={!dirty || session.saving || locked}
          onClick={() =>
            void editor()
              .save(homeId, deviceIds ?? null)
              .then(report)
          }
        >
          {session.saving ? t('home3d.edit.saving') : t('home3d.edit.save')}
        </Button>
      </div>

      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('home3d.edit.discardDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('home3d.edit.discardDialog.description')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDiscard(false)}>
              {t('home3d.edit.discardDialog.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                editor().discard(homeId);
                setConfirmDiscard(false);
              }}
            >
              {t('home3d.edit.discardDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={session.conflict !== null}
        onOpenChange={(open) => {
          if (!open) editor().dismissConflict(homeId);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('home3d.edit.conflict.title')}</DialogTitle>
            <DialogDescription>
              {t('home3d.edit.conflict.description')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={session.saving}
              onClick={() => editor().dismissConflict(homeId)}
            >
              {t('home3d.edit.conflict.cancel')}
            </Button>
            <Button
              variant="outline"
              disabled={session.saving}
              onClick={() =>
                void editor()
                  .resolveConflict(homeId, 'reload', deviceIds ?? null)
                  .then(report)
              }
            >
              {t('home3d.edit.conflict.reload')}
            </Button>
            <Button
              disabled={session.saving}
              onClick={() =>
                void editor()
                  .resolveConflict(homeId, 'overwrite', deviceIds ?? null)
                  .then(report)
              }
            >
              {t('home3d.edit.conflict.overwrite')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
