import { freshId } from '../../vendor/home-layout';
import type {
  FloorMaterial,
  HomeLayoutDoc,
  Room,
  RoomKind,
  Vec2,
} from '../../vendor/home-layout';

const FLOORS: Readonly<Record<RoomKind, FloorMaterial>> = {
  living: 'wood',
  kitchen: 'tile',
  dining: 'wood',
  bedroom: 'wood',
  bathroom: 'tile',
  toilet: 'tile',
  hall: 'wood',
  office: 'wood',
  laundry: 'tile',
  storage: 'concrete',
  garage: 'concrete',
  terrace: 'stone',
  other: 'wood',
};

/** The floor a new room of this kind usually has. */
export function defaultFloor(kind: RoomKind): FloorMaterial {
  return FLOORS[kind] ?? 'wood';
}

/** A new room drawn on the level, with the floor of its kind. */
export function roomFor(
  doc: HomeLayoutDoc,
  levelId: string,
  polygon: Vec2[],
  kind: RoomKind,
  name: string,
): Room {
  return {
    id: freshId(doc, 'r'),
    levelId,
    name,
    kind,
    polygon,
    floor: defaultFloor(kind),
  };
}
