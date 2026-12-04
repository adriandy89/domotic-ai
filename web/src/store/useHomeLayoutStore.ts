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
  pending: Record<string, number | undefined>;
  fetchLayout: (homeId: string) => Promise<void>;
  saveLayout: (
    homeId: string,
    data: HomeLayoutDoc,
    baseVersion: number,
  ) => Promise<SaveLayoutResult>;
  /** Someone saved version `version`: reload if we hold an older one. */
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
    if ((s.layouts[homeId]?.version ?? 0) < want) void s.fetchLayout(homeId);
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
        }>(`/homes/${encodeURIComponent(homeId)}/layout`);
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

    saveLayout: async (homeId, data, baseVersion) => {
      set((s) => ({ saving: { ...s.saving, [homeId]: true } }));
      try {
        const res = await api.put<{ ok: true; version: number }>(
          `/homes/${encodeURIComponent(homeId)}/layout`,
          { data, baseVersion },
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

    invalidate: (homeId, version) => {
      const s = get();
      // In flight: what it brings back may already be stale. Check once done.
      if (s.loading[homeId] || s.saving[homeId]) {
        const pending = s.pending[homeId] ?? 0;
        if (version > pending)
          set((st) => ({ pending: { ...st.pending, [homeId]: version } }));
        return;
      }
      const current = s.layouts[homeId];
      // Not loaded: it will load fresh when the tab opens.
      if (current === undefined) return;
      if ((current?.version ?? 0) >= version) return;
      void s.fetchLayout(homeId);
    },
  };
});
