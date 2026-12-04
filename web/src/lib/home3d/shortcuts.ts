/** What a key press means in the 3D editor. */
export type EditorShortcut =
  | 'undo'
  | 'redo'
  | 'delete'
  | 'rotate'
  | 'rotateLarge'
  | 'duplicate'
  | 'cancel'
  | 'finish';

/** The parts of a KeyboardEvent the mapping reads (testable without DOM). */
export interface ShortcutEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
}

const FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * The editor shortcut of a key press, or null:
 * Ctrl/⌘+Z undo, Ctrl/⌘+Shift+Z or Ctrl/⌘+Y redo, Delete/Backspace delete,
 * R rotate (Shift+R by 90°), Ctrl/⌘+D duplicate, Esc cancel, Enter finish.
 * Keys typed into a field stay there (Esc excepted).
 */
export function editorShortcut(e: ShortcutEvent): EditorShortcut | null {
  if (e.key === 'Escape') return 'cancel';
  const t = e.target;
  if (t && (FIELDS.has(t.tagName ?? '') || t.isContentEditable)) return null;
  if (e.altKey) return null;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (k === 'y') return 'redo';
    if (k === 'd') return 'duplicate';
    return null;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') return 'delete';
  if (e.key === 'Enter') return 'finish';
  if (k === 'r') return e.shiftKey ? 'rotateLarge' : 'rotate';
  return null;
}
