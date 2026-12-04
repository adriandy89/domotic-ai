import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  sanitizeFavorites,
  toggleFavorite,
  type FavoritesByUser,
} from '../lib/favorites';
import { useAuthStore } from './useAuthStore';

interface FavoritesState {
  byUser: FavoritesByUser;
  toggle: (userId: string, deviceId: string) => void;
}

/** Pinned devices for the dashboard's quick controls (this device only). */
export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set) => ({
      byUser: {},
      toggle: (userId, deviceId) =>
        set((state) => ({
          byUser: {
            ...state.byUser,
            [userId]: toggleFavorite(state.byUser[userId] ?? [], deviceId),
          },
        })),
    }),
    {
      name: 'favorites-storage',
      partialize: (s) => ({ byUser: s.byUser }),
      merge: (persisted, current) => ({
        ...current,
        byUser: sanitizeFavorites(
          (persisted as { byUser?: unknown } | undefined)?.byUser,
        ),
      }),
    },
  ),
);

const NO_FAVORITES: string[] = [];

/** The signed-in user's favourite device ids, and a toggle for them. */
export function useFavorites() {
  const userId = useAuthStore((s) => s.user?.id);
  const ids = useFavoritesStore((s) =>
    userId ? (s.byUser[userId] ?? NO_FAVORITES) : NO_FAVORITES,
  );
  const toggleStored = useFavoritesStore((s) => s.toggle);
  const toggle = (deviceId: string) => {
    if (userId) toggleStored(userId, deviceId);
  };
  return { ids, toggle, canEdit: !!userId };
}
