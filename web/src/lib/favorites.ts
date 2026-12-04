/** Device favourites: an ordered list of device ids per user. */
export type FavoritesByUser = Record<string, string[]>;

/** Most favourites kept per user. */
export const MAX_FAVORITES = 100;

export function toggleFavorite(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Parse what localStorage holds; anything malformed is dropped. */
export function sanitizeFavorites(value: unknown): FavoritesByUser {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  const out: FavoritesByUser = {};
  for (const [userId, ids] of Object.entries(value)) {
    // `out.__proto__ = …` would swap the prototype instead of adding a key.
    if (userId === '__proto__' || !Array.isArray(ids)) continue;
    out[userId] = [
      ...new Set(ids.filter((id): id is string => typeof id === 'string')),
    ].slice(0, MAX_FAVORITES);
  }
  return out;
}

/**
 * The favourite devices still present, in the user's order. Only own keys
 * count, so an id such as `constructor` never resolves to a prototype member.
 */
export function pinnedDevices<T>(
  ids: readonly string[],
  devices: Record<string, T>,
): T[] {
  return ids
    .filter((id) => Object.hasOwn(devices, id))
    .map((id) => devices[id]);
}
