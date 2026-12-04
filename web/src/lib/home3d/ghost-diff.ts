import type { HomeLayoutDoc } from '../../vendor/home-layout';

export interface DocDiff {
  /** Scene keys (`wall:w1`, `opening:w1:d1`, `item:i1`) new in `after`. */
  added: Set<string>;
  /** Scene keys of `before` that `after` no longer has. */
  removed: Set<string>;
  /** Items and walls that are in both but changed place, size or turn. */
  moved: Set<string>;
  addedRooms: Set<string>;
  removedRooms: Set<string>;
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

function keys(doc: HomeLayoutDoc): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const w of doc.walls) {
    out.set(`wall:${w.id}`, [w.a, w.b, w.thickness, w.height]);
    for (const o of w.openings) {
      out.set(`opening:${w.id}:${o.id}`, [o.offset, o.width, o.height, o.sill]);
    }
  }
  for (const i of doc.items) {
    out.set(`item:${i.id}`, [i.levelId, i.position, i.rotation]);
  }
  return out;
}

/**
 * What changed between two drafts, as the scene draws it: the assistant's
 * new things glow, what it removes shows as red ghosts, what it moved is
 * marked. Unchanged objects are shared between drafts, so most comparisons
 * stop at identity.
 */
export function diffDocs(before: HomeLayoutDoc, after: HomeLayoutDoc): DocDiff {
  const diff: DocDiff = {
    added: new Set(),
    removed: new Set(),
    moved: new Set(),
    addedRooms: new Set(),
    removedRooms: new Set(),
  };
  if (before === after) return diff;
  const a = keys(before);
  const b = keys(after);
  for (const [key, shape] of b) {
    if (!a.has(key)) diff.added.add(key);
    else if (!sameJson(a.get(key), shape)) diff.moved.add(key);
  }
  for (const key of a.keys()) if (!b.has(key)) diff.removed.add(key);
  const roomsBefore = new Set(before.rooms.map((r) => r.id));
  const roomsAfter = new Set(after.rooms.map((r) => r.id));
  for (const id of roomsAfter)
    if (!roomsBefore.has(id)) diff.addedRooms.add(id);
  for (const id of roomsBefore)
    if (!roomsAfter.has(id)) diff.removedRooms.add(id);
  return diff;
}
