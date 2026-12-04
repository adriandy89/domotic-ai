import { create } from 'zustand';
import { api } from '../lib/api';
import { saveErrorKind } from '../lib/home3d/save-error';
import type { LayoutSaveError } from '../lib/home3d/save-error';
import { validateLayout } from '../vendor/home-layout';
import type { HomeLayoutDoc } from '../vendor/home-layout';

export interface HomeLayoutEntry {
  data: HomeLayoutDoc;
  version: number;
  updated_at: string;
}

export type SaveLayoutResult =
  { ok: true; version: number } | { ok: false; error: LayoutSaveError };

/** Where a saved version came from (kept with its revision). */
export type LayoutSource = 'manual' | 'template' | 'assistant' | 'restore';

/** A saved version, as the history lists it. */
export interface LayoutRevision {
  version: number;
  source: string;
  created_at: string;
  author: string | null;
}

/**
 * What was announced while a load or save was in flight, to check once it
 * settles: the newest version, and whether the last news was a deletion
 * (versions start again from 1 after one).
 */
export interface PendingNews {
  max: number;
  deleted: boolean;
}

const layoutUrl = (homeId: string) =>
  `/homes/${encodeURIComponent(homeId)}/layout`;

interface HomeLayoutState {
  /** undefined: not loaded yet; null: the home has no layout. */
  layouts: Record<string, HomeLayoutEntry | null | undefined>;
  loading: Record<string, boolean>;
  /** The last load failed (network, or a document the engine refuses). */
  failed: Record<string, boolean>;
  /** A save of ours is in flight: its own "updated" event is not news. */
  saving: Record<string, boolean>;
  /**
   * The newest version announced while a load or a save was in flight: once
   * it settles, reload if what we hold is older.
   */
  pending: Record<string, PendingNews | undefined>;
  fetchLayout: (homeId: string) => Promise<void>;
  saveLayout: (
    homeId: string,
    data: HomeLayoutDoc,
    baseVersion: number,
    source?: LayoutSource,
  ) => Promise<SaveLayoutResult>;
  /** Deletes the layout (and its history) if it is still `baseVersion`. */
  deleteLayout: (
    homeId: string,
    baseVersion: number,
  ) => Promise<{ ok: true } | { ok: false; error: LayoutSaveError }>;
  /** The saved versions, newest first; null when they could not be read. */
  fetchRevisions: (homeId: string) => Promise<LayoutRevision[] | null>;
  /** A saved version's document, or null (unreadable or refused). */
  fetchRevision: (
    homeId: string,
    version: number,
  ) => Promise<HomeLayoutDoc | null>;
  /**
   * Someone saved version `version` (0: deleted the layout): reload if what
   * we hold is older (or still there).
   */
  invalidate: (homeId: string, version: number) => void;
}

/**
 * The 3D layout of each home (GET/PUT /homes/:id/layout). What the server
 * sends is checked again with the engine: a document it refuses is never
 * drawn (fail closed), the tab shows a load error instead.
 */
export const useHomeLayoutStore = create<HomeLayoutState>((set, get) => {
  /** A load or save ended: catch up with a version announced meanwhile. */
  const settle = (homeId: string) => {
    const s = get();
    const want = s.pending[homeId];
    if (s.loading[homeId] || s.saving[homeId] || want === undefined) return;
    set((st) => ({ pending: { ...st.pending, [homeId]: undefined } }));
    const held = s.layouts[homeId];
    // After a deletion, only a home that still shows a layout reloads.
    const stale = want.deleted
      ? held != null
      : (held?.version ?? 0) < want.max;
    if (stale) void s.fetchLayout(homeId);
  };

  return {
    layouts: {},
    loading: {},
    failed: {},
    saving: {},
    pending: {},

    fetchLayout: async (homeId) => {
      if (get().loading[homeId]) return;
      set((s) => ({
        loading: { ...s.loading, [homeId]: true },
        failed: { ...s.failed, [homeId]: false },
      }));
      try {
        const res = await api.get<{
          layout: { data: unknown; version: number; updated_at: string } | null;
        }>(layoutUrl(homeId));
        const layout = res.data.layout;
        let entry: HomeLayoutEntry | null = null;
        if (layout) {
          const check = validateLayout(layout.data, { warnings: false });
          if (!check.ok) throw new Error('Invalid layout from the server');
          entry = {
            data: check.doc,
            version: layout.version,
            updated_at: layout.updated_at,
          };
        }
        set((s) => ({ layouts: { ...s.layouts, [homeId]: entry } }));
      } catch {
        set((s) => ({ failed: { ...s.failed, [homeId]: true } }));
      } finally {
        set((s) => ({ loading: { ...s.loading, [homeId]: false } }));
        settle(homeId);
      }
    },

    saveLayout: async (homeId, data, baseVersion, source) => {
      set((s) => ({ saving: { ...s.saving, [homeId]: true } }));
      try {
        const res = await api.put<{ ok: true; version: number }>(
          layoutUrl(homeId),
          { data, baseVersion, ...(source ? { source } : {}) },
        );
        const version = res.data.version;
        set((s) => ({
          layouts: {
            ...s.layouts,
            [homeId]: { data, version, updated_at: new Date().toISOString() },
          },
        }));
        return { ok: true, version };
      } catch (error) {
        return { ok: false, error: saveErrorKind(error) };
      } finally {
        set((s) => ({ saving: { ...s.saving, [homeId]: false } }));
        settle(homeId);
      }
    },

    deleteLayout: async (homeId, baseVersion) => {
      set((s) => ({ saving: { ...s.saving, [homeId]: true } }));
      try {
        await api.delete(layoutUrl(homeId), { params: { baseVersion } });
        set((s) => ({ layouts: { ...s.layouts, [homeId]: null } }));
        return { ok: true };
      } catch (error) {
        return { ok: false, error: saveErrorKind(error) };
      } finally {
        set((s) => ({ saving: { ...s.saving, [homeId]: false } }));
        settle(homeId);
      }
    },

    fetchRevisions: async (homeId) => {
      try {
        const res = await api.get<{ revisions: LayoutRevision[] }>(
          `${layoutUrl(homeId)}/revisions`,
        );
        return Array.isArray(res.data.revisions) ? res.data.revisions : null;
      } catch {
        return null;
      }
    },

    fetchRevision: async (homeId, version) => {
      try {
        const res = await api.get<{ data: unknown }>(
          `${layoutUrl(homeId)}/revisions/${encodeURIComponent(version)}`,
        );
        const check = validateLayout(res.data.data, { warnings: false });
        return check.ok ? check.doc : null;
      } catch {
        return null;
      }
    },

    invalidate: (homeId, version) => {
      const s = get();
      // In flight: what it brings back may already be stale. Check once done.
      if (s.loading[homeId] || s.saving[homeId]) {
        const before = s.pending[homeId];
        const news: PendingNews =
          version === 0
            ? { max: 0, deleted: true }
            : { max: Math.max(before?.max ?? 0, version), deleted: false };
        set((st) => ({ pending: { ...st.pending, [homeId]: news } }));
        return;
      }
      const current = s.layouts[homeId];
      // Not loaded: it will load fresh when the tab opens.
      if (current === undefined) return;
      // A home with no layout yet (null) reloads for any new version.
      const upToDate =
        version === 0 ? current === null : (current?.version ?? 0) >= version;
      if (upToDate) return;
      void s.fetchLayout(homeId);
    },
  };
});
