/** Device favourites: an ordered list of device ids per user. */
export type FavoritesByUser = Record<string, string[]>;

export function toggleFavorite(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Parse what localStorage holds; anything malformed is dropped. */
export function sanitizeFavorites(value: unknown): FavoritesByUser {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  const out: FavoritesByUser = {};
  for (const [userId, ids] of Object.entries(value)) {
    if (!Array.isArray(ids)) continue;
    out[userId] = [
      ...new Set(ids.filter((id): id is string => typeof id === 'string')),
    ];
  }
  return out;
}
