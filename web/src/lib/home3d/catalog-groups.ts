import { CATALOG, CATALOG_IDS, ROOM_KINDS } from '../../vendor/home-layout';
import type { CatalogId, RoomKind } from '../../vendor/home-layout';

/** The kinds of room the catalog has furniture for, in the usual order. */
export function catalogKinds(): RoomKind[] {
  return ROOM_KINDS.filter(
    (k) =>
      k !== 'other' &&
      CATALOG_IDS.some((id) => CATALOG[id].roomKinds.includes(k)),
  );
}

/**
 * The pieces for a kind of room, or all of them. A kind with no furniture
 * of its own (`other`) gets the whole catalog rather than an empty list.
 */
export function catalogFor(kind: RoomKind | 'all'): CatalogId[] {
  if (kind === 'all' || kind === 'other') return [...CATALOG_IDS];
  const ids = CATALOG_IDS.filter((id) => CATALOG[id].roomKinds.includes(kind));
  return ids.length > 0 ? ids : [...CATALOG_IDS];
}
