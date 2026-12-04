import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { editErrorKey } from '../../../lib/home3d/edit-errors';
import {
  editorShortcut,
  type EditorShortcut,
} from '../../../lib/home3d/shortcuts';
import { useLayoutEditorStore } from '../../../store/useLayoutEditorStore';
import type { DispatchResult } from '../../../store/useLayoutEditorStore';
import {
  duplicateItemOp,
  removeOps,
  snapAngle,
} from '../../../vendor/home-layout';
import type { LayoutOp } from '../../../vendor/home-layout';

/** Applies ops to the draft; a refusal is told in words. */
export function useEditorDispatch(homeId: string) {
  const { t } = useTranslation();
  return useCallback(
    (ops: readonly LayoutOp[]): DispatchResult => {
      const res = useLayoutEditorStore.getState().dispatch(homeId, ops);
      if (!res.ok) toast.error(t(editErrorKey(res.code)));
      return res;
    },
    [homeId, t],
  );
}

/**
 * The editor's keyboard, on the whole page while an edit mode is on:
 * undo/redo, delete the selection (a room with its own walls), rotate the
 * selected piece or device or the one in hand (R: 15°, Shift+R: 90°),
 * duplicate a piece, Esc to drop what is in hand / the tool / the selection.
 * The tool on the canvas sees Esc and Enter first (`consume`): they end a
 * wall being drawn or cancel a drag before anything else.
 */
export function useEditorShortcuts(
  homeId: string,
  enabled: boolean,
  consume?: (cut: EditorShortcut) => boolean,
) {
  const dispatch = useEditorDispatch(homeId);
  const consumeRef = useRef(consume);
  useLayoutEffect(() => {
    consumeRef.current = consume;
  });

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const cut = editorShortcut({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        target: e.target instanceof HTMLElement ? e.target : null,
      });
      const editor = useLayoutEditorStore.getState();
      const s = editor.sessions[homeId];
      if (!cut || !s) return;
      // A dialog is open: its own keys win.
      if (document.querySelector('[role="dialog"]')) return;
      if (consumeRef.current?.(cut)) {
        e.preventDefault();
        return;
      }
      if (cut === 'finish') return;
      const sel = s.selection;
      const step = cut === 'rotateLarge' ? 90 : 15;
      switch (cut) {
        case 'undo':
          editor.undo(homeId);
          break;
        case 'redo':
          editor.redo(homeId);
          break;
        case 'cancel':
          if (s.placing) editor.setPlacing(homeId, null);
          else if (s.tool !== 'select') editor.setTool(homeId, 'select');
          else if (sel) editor.select(homeId, null);
          else return;
          break;
        case 'delete': {
          if (!sel) return;
          const ops = removeOps(
            s.doc,
            sel.kind === 'room' ? { ...sel, withWalls: true } : sel,
          );
          if (ops.length === 0) return;
          dispatch(ops);
          break;
        }
        case 'rotate':
        case 'rotateLarge': {
          if (s.placing) {
            editor.setPlacing(homeId, {
              ...s.placing,
              rotation: snapAngle(s.placing.rotation + step),
            });
          } else if (sel?.kind === 'item') {
            const item = s.doc.items.find((i) => i.id === sel.id);
            if (!item) return;
            dispatch([
              {
                op: 'item.update',
                id: item.id,
                patch: { rotation: snapAngle(item.rotation + step) },
              },
            ]);
          } else if (sel?.kind === 'device') {
            const p = s.doc.devices.find((d) => d.deviceId === sel.id);
            if (!p) return;
            dispatch([
              {
                op: 'device.place',
                placement: { ...p, rotation: snapAngle(p.rotation + step) },
              },
            ]);
          } else return;
          break;
        }
        case 'duplicate': {
          if (sel?.kind !== 'item') return;
          const op = duplicateItemOp(s.doc, sel.id);
          if (!op || op.op !== 'item.add') return;
          if (dispatch([op]).ok)
            editor.select(homeId, { kind: 'item', id: op.item.id });
          break;
        }
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, homeId, dispatch]);
}
