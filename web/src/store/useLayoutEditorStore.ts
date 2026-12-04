import { create } from 'zustand';
import type { LayoutSaveError } from '../lib/home3d/save-error';
import { applyOps, emptyLayout } from '../vendor/home-layout';
import type {
  EntityRef,
  HomeLayoutDoc,
  LayoutOp,
  OpResult,
  RoomKind,
} from '../vendor/home-layout';
import { useHomeLayoutStore } from './useHomeLayoutStore';
import type { HomeLayoutEntry, LayoutSource } from './useHomeLayoutStore';

/** Undo steps kept per home. */
export const UNDO_LIMIT = 100;

export type EditorMode =
  'view' | 'build' | 'decorate' | 'devices' | 'assistant';
export type BuildTool = 'select' | 'room' | 'wall' | 'door' | 'window' | 'gap';

/** What is "in hand" to drop on the floor: a catalog piece or a device. */
export type Placing =
  | { kind: 'item'; catalogId: string; rotation: number }
  | { kind: 'device'; deviceId: string; rotation: number }
  | null;

/** The editor of one home: its draft, history and tools. */
export interface EditorSession {
  /** What the server holds (version 0: nothing yet; doc: where we started). */
  base: { doc: HomeLayoutDoc; version: number };
  doc: HomeLayoutDoc;
  past: HomeLayoutDoc[];
  future: HomeLayoutDoc[];
  /** Source of the next save: `restore` after restoring, else `manual`. */
  source: LayoutSource;
  mode: EditorMode;
  tool: BuildTool;
  /** What the room tool draws next. */
  roomKind: RoomKind;
  selection: EntityRef | null;
  placing: Placing;
  /** A gesture in progress (a drag): drawn, never an undo step. */
  preview: HomeLayoutDoc | null;
  /** Someone saved first: reload or overwrite. */
  conflict: { currentVersion: number | null } | null;
  saving: boolean;
}

export type DispatchResult =
  | { ok: true; results: OpResult[] }
  | { ok: false; code: string; message: string; results: OpResult[] };

export type EditorSaveResult =
  { ok: true; dropped: number } | { ok: false; error: LayoutSaveError };

/** Unsaved changes: the draft is not the saved document (by identity). */
export const isDirty = (s: EditorSession | undefined): boolean =>
  !!s && s.doc !== s.base.doc;

interface EditorState {
  sessions: Record<string, EditorSession | undefined>;
  /** The home whose editor is on screen in an edit mode (the chat hides). */
  onScreen: string | null;
  setOnScreen: (homeId: string | null) => void;
  /** Opens a home; an existing draft is kept (in-app navigation). */
  open: (
    homeId: string,
    entry: HomeLayoutEntry | null,
    levelName: string,
  ) => void;
  /**
   * Applies a batch to the draft, all or nothing: one undo step. `how` is
   * recorded as the save's source (`assistant` for accepted suggestions).
   */
  dispatch: (
    homeId: string,
    ops: readonly LayoutOp[],
    how?: LayoutSource,
  ) => DispatchResult;
  /** Replaces the draft with an earlier version: one undo step. */
  restore: (homeId: string, doc: HomeLayoutDoc) => void;
  undo: (homeId: string) => void;
  redo: (homeId: string) => void;
  setPreview: (homeId: string, doc: HomeLayoutDoc | null) => void;
  setMode: (homeId: string, mode: EditorMode) => void;
  setTool: (homeId: string, tool: BuildTool) => void;
  setPlacing: (homeId: string, placing: Placing) => void;
  setRoomKind: (homeId: string, kind: RoomKind) => void;
  /**
   * Selects what exists in the draft, or in `within`: the assistant's
   * suggestion, while it is shown.
   */
  select: (
    homeId: string,
    ref: EntityRef | null,
    within?: HomeLayoutDoc,
  ) => void;
  /** Back to what is saved. */
  discard: (homeId: string) => void;
  /**
   * The saved layout changed elsewhere: follow it unless there is a draft.
   * Deleted elsewhere (`null`), a draft stays, to be saved as a new layout.
   */
  rebase: (homeId: string, entry: HomeLayoutEntry | null) => void;
  /** Forgets the home's editor (its layout was reset). */
  close: (homeId: string) => void;
  /**
   * Saves the draft. Placements of devices no longer in `homeDeviceIds` are
   * dropped first (the server refuses them); pass null when the home's
   * device list is not loaded, to drop nothing.
   */
  save: (
    homeId: string,
    homeDeviceIds: readonly string[] | null,
  ) => Promise<EditorSaveResult>;
  resolveConflict: (
    homeId: string,
    choice: 'reload' | 'overwrite',
    homeDeviceIds: readonly string[] | null,
  ) => Promise<EditorSaveResult | null>;
  /** Closes the conflict without choosing: the draft stays unsaved. */
  dismissConflict: (homeId: string) => void;
}

const NOT_OPEN: DispatchResult = {
  ok: false,
  code: 'NOT_OPEN',
  message: 'No editor is open for that home',
  results: [],
};

function fresh(
  entry: HomeLayoutEntry | null,
  levelName: string,
  ui?: Pick<EditorSession, 'mode' | 'tool' | 'roomKind'>,
): EditorSession {
  const doc = entry?.data ?? emptyLayout(levelName);
  return {
    base: { doc, version: entry?.version ?? 0 },
    doc,
    past: [],
    future: [],
    source: 'manual',
    mode: ui?.mode ?? 'view',
    tool: ui?.tool ?? 'select',
    roomKind: ui?.roomKind ?? 'other',
    selection: null,
    placing: null,
    preview: null,
    conflict: null,
    saving: false,
  };
}

/** How each draft came to be (an edit, a restored version…). */
const origin = new WeakMap<HomeLayoutDoc, LayoutSource>();

/**
 * What saving `doc` records as its source: the latest change since the
 * saved version that was not a plain edit (a restore stays a restore after
 * a tweak), else `manual`. Undo and redo move through the same snapshots, so
 * undoing a restore saves as `manual` again.
 */
function draftSource(
  doc: HomeLayoutDoc,
  past: readonly HomeLayoutDoc[],
  baseDoc: HomeLayoutDoc,
): LayoutSource {
  const chain = [doc, ...[...past].reverse()];
  for (const d of chain) {
    if (d === baseDoc) break;
    const how = origin.get(d);
    if (how && how !== 'manual') return how;
  }
  return 'manual';
}

/** Is `ref` still in `doc`? A selection never points at nothing. */
function exists(doc: HomeLayoutDoc, ref: EntityRef | null): boolean {
  if (!ref) return false;
  switch (ref.kind) {
    case 'level':
      return doc.levels.some((l) => l.id === ref.id);
    case 'room':
      return doc.rooms.some((r) => r.id === ref.id);
    case 'wall':
      return doc.walls.some((w) => w.id === ref.id);
    case 'opening':
      return doc.walls.some(
        (w) => w.id === ref.wallId && w.openings.some((o) => o.id === ref.id),
      );
    case 'item':
      return doc.items.some((i) => i.id === ref.id);
    case 'device':
      return doc.devices.some((d) => d.deviceId === ref.id);
    default:
      return false;
  }
}

/**
 * The manual editor's state, per home. The draft only changes through
 * `dispatch` (the engine's `applyOps`, the same ops the design assistant
 * produces) or `restore`; undo and redo keep immutable snapshots, which share
 * structure, so they cost little and restore exactly.
 */
export const useLayoutEditorStore = create<EditorState>((set, get) => {
  const patch = (homeId: string, change: Partial<EditorSession>) =>
    set((st) => {
      const s = st.sessions[homeId];
      return s
        ? { sessions: { ...st.sessions, [homeId]: { ...s, ...change } } }
        : st;
    });

  /** A new draft: pushes the current one to undo, clears redo. */
  const commit = (
    homeId: string,
    s: EditorSession,
    doc: HomeLayoutDoc,
    how: LayoutSource = 'manual',
  ) => {
    origin.set(doc, how);
    const past = [...s.past, s.doc].slice(-UNDO_LIMIT);
    patch(homeId, {
      doc,
      past,
      future: [],
      preview: null,
      selection: exists(doc, s.selection) ? s.selection : null,
      source: draftSource(doc, past, s.base.doc),
    });
  };

  const persist = async (
    homeId: string,
    baseVersion: number,
    homeDeviceIds: readonly string[] | null,
  ): Promise<EditorSaveResult> => {
    const s = get().sessions[homeId];
    if (!s) return { ok: false, error: { kind: 'invalid' } };
    let doc = s.doc;
    let dropped = 0;
    if (homeDeviceIds) {
      const mine = new Set(homeDeviceIds);
      const kept = doc.devices.filter((d) => mine.has(d.deviceId));
      dropped = doc.devices.length - kept.length;
      if (dropped > 0) doc = { ...doc, devices: kept };
    }
    patch(homeId, { saving: true });
    const layouts = useHomeLayoutStore.getState();
    let res = await layouts.saveLayout(homeId, doc, baseVersion, s.source);
    // Devices deleted or moved to another home (the browser's list may not
    // know yet): the API names them; their placements go, and one retry.
    if (!res.ok && res.error.kind === 'foreignDevices') {
      const gone = new Set(res.error.deviceIds);
      const kept = doc.devices.filter((d) => !gone.has(d.deviceId));
      if (kept.length < doc.devices.length) {
        dropped += doc.devices.length - kept.length;
        doc = { ...doc, devices: kept };
        res = await layouts.saveLayout(homeId, doc, baseVersion, s.source);
      }
    }
    const now = get().sessions[homeId];
    if (!now) return res.ok ? { ok: true, dropped } : res;
    if (!res.ok) {
      patch(homeId, {
        saving: false,
        conflict:
          res.error.kind === 'conflict'
            ? { currentVersion: res.error.currentVersion }
            : now.conflict,
      });
      return res;
    }
    // Edits made while saving stay a draft on top of the new base.
    const editedMeanwhile = now.doc !== s.doc;
    patch(homeId, {
      saving: false,
      conflict: null,
      source: 'manual',
      base: { doc, version: res.version },
      ...(editedMeanwhile ? {} : { doc }),
    });
    return { ok: true, dropped };
  };

  return {
    sessions: {},
    onScreen: null,

    setOnScreen: (onScreen) => {
      if (get().onScreen !== onScreen) set({ onScreen });
    },

    open: (homeId, entry, levelName) => {
      const s = get().sessions[homeId];
      if (s && (isDirty(s) || s.base.version === (entry?.version ?? 0))) return;
      set((st) => ({
        sessions: { ...st.sessions, [homeId]: fresh(entry, levelName, s) },
      }));
    },

    dispatch: (homeId, ops, how = 'manual') => {
      const s = get().sessions[homeId];
      if (!s) return NOT_OPEN;
      const { doc, results } = applyOps(s.doc, ops);
      const failed = results.find((r) => !r.ok);
      if (failed && !failed.ok) {
        return {
          ok: false,
          code: failed.code,
          message: failed.message,
          results,
        };
      }
      if (ops.length > 0) commit(homeId, s, doc, how);
      return { ok: true, results };
    },

    restore: (homeId, doc) => {
      const s = get().sessions[homeId];
      if (s) commit(homeId, s, doc, 'restore');
    },

    undo: (homeId) => {
      const s = get().sessions[homeId];
      const prev = s?.past[s.past.length - 1];
      if (!s || !prev) return;
      const past = s.past.slice(0, -1);
      patch(homeId, {
        doc: prev,
        past,
        future: [s.doc, ...s.future],
        preview: null,
        selection: exists(prev, s.selection) ? s.selection : null,
        source: draftSource(prev, past, s.base.doc),
      });
    },

    redo: (homeId) => {
      const s = get().sessions[homeId];
      const next = s?.future[0];
      if (!s || !next) return;
      const past = [...s.past, s.doc].slice(-UNDO_LIMIT);
      patch(homeId, {
        doc: next,
        past,
        future: s.future.slice(1),
        preview: null,
        selection: exists(next, s.selection) ? s.selection : null,
        source: draftSource(next, past, s.base.doc),
      });
    },

    setPreview: (homeId, doc) => patch(homeId, { preview: doc }),

    // A selection made in another mode is not shown there: Delete must not
    // act on it unseen.
    setMode: (homeId, mode) =>
      patch(homeId, {
        mode,
        tool: 'select',
        placing: null,
        preview: null,
        selection: null,
      }),

    setTool: (homeId, tool) =>
      patch(homeId, { tool, placing: null, preview: null }),

    setPlacing: (homeId, placing) =>
      patch(homeId, {
        placing,
        preview: null,
        ...(placing ? { selection: null } : {}),
      }),

    setRoomKind: (homeId, roomKind) => patch(homeId, { roomKind }),

    select: (homeId, ref, within) => {
      const s = get().sessions[homeId];
      if (s)
        patch(homeId, {
          selection: exists(within ?? s.doc, ref) ? ref : null,
        });
    },

    discard: (homeId) => {
      const s = get().sessions[homeId];
      if (!s) return;
      patch(homeId, {
        doc: s.base.doc,
        past: [],
        future: [],
        preview: null,
        selection: null,
        placing: null,
        conflict: null,
        source: 'manual',
      });
    },

    rebase: (homeId, entry) => {
      const s = get().sessions[homeId];
      if (!s || s.saving) return;
      if (isDirty(s)) {
        // Deleted elsewhere: the draft is now a new layout (saved with
        // baseVersion 0); kept against an empty base so it stays unsaved.
        if (entry === null && s.base.version > 0) {
          const name = s.doc.levels[0]?.name ?? '';
          patch(homeId, { base: { doc: fresh(null, name).doc, version: 0 } });
        }
        return;
      }
      if (s.base.version === (entry?.version ?? 0)) return;
      // Clean and deleted elsewhere: nothing to keep, back to the empty state.
      if (entry === null) {
        get().close(homeId);
        return;
      }
      const next = fresh(entry, s.doc.levels[0]?.name ?? '', s);
      patch(homeId, {
        ...next,
        selection: exists(next.doc, s.selection) ? s.selection : null,
      });
    },

    close: (homeId) =>
      set((st) => {
        if (!st.sessions[homeId]) return st;
        const sessions = { ...st.sessions };
        delete sessions[homeId];
        return { sessions };
      }),

    save: async (homeId, homeDeviceIds) => {
      const s = get().sessions[homeId];
      if (!s) return { ok: false, error: { kind: 'invalid' } };
      return persist(homeId, s.base.version, homeDeviceIds);
    },

    dismissConflict: (homeId) => patch(homeId, { conflict: null }),

    resolveConflict: async (homeId, choice, homeDeviceIds) => {
      const s = get().sessions[homeId];
      if (!s?.conflict) return null;
      if (choice === 'overwrite') {
        let version = s.conflict.currentVersion;
        if (version === null) {
          // The server did not say: ask for what it holds now.
          await useHomeLayoutStore.getState().fetchLayout(homeId);
          version = useHomeLayoutStore.getState().layouts[homeId]?.version ?? 0;
        }
        return persist(homeId, version, homeDeviceIds);
      }
      await useHomeLayoutStore.getState().fetchLayout(homeId);
      const layouts = useHomeLayoutStore.getState();
      if (layouts.failed[homeId])
        return { ok: false, error: { kind: 'network' } };
      const entry = layouts.layouts[homeId] ?? null;
      patch(homeId, fresh(entry, s.doc.levels[0]?.name ?? '', s));
      return null;
    },
  };
});
