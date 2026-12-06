import { deviceRooms, type HomeLayoutDoc } from '@app/home-layout';
import type { DisplayRoom } from '@app/models';

/**
 * The room each placed device stands in, for the display's device cards:
 * `order` sorts the rooms by level, from the ground up, then by name. With
 * more than one level the name says which. A placed device outside every
 * room maps to null; a device not placed is not in the map.
 */
export function displayRooms(
  doc: HomeLayoutDoc,
): Map<string, DisplayRoom | null> {
  const levels = new Map(doc.levels.map((l) => [l.id, l]));
  const named = doc.levels.length > 1;
  const sorted = [...doc.rooms].sort(
    (a, b) =>
      (levels.get(a.levelId)?.elevation ?? 0) -
        (levels.get(b.levelId)?.elevation ?? 0) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  const rooms = new Map(
    sorted.map((r, order): [string, DisplayRoom] => {
      const level = levels.get(r.levelId)?.name;
      return [
        r.id,
        {
          id: r.id,
          name: named && level ? `${r.name} · ${level}` : r.name,
          order,
        },
      ];
    }),
  );
  return new Map(
    [...deviceRooms(doc)].map(([deviceId, roomId]) => [
      deviceId,
      roomId === null ? null : (rooms.get(roomId) ?? null),
    ]),
  );
}
