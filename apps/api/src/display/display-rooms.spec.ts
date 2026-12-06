import type { HomeLayoutDoc } from '@app/home-layout';
import { displayRooms } from './display-rooms';

const square = (x: number, z: number, w = 4): [number, number][] => [
  [x, z],
  [x + w, z],
  [x + w, z + 4],
  [x, z + 4],
];

function doc(over: Partial<HomeLayoutDoc> = {}): HomeLayoutDoc {
  return {
    schemaVersion: 1,
    levels: [{ id: 'l0', name: 'Planta baja', elevation: 0, height: 2.6 }],
    rooms: [
      {
        id: 'r1',
        levelId: 'l0',
        name: 'Salón',
        kind: 'living',
        floor: 'wood',
        polygon: square(0, 0),
      },
      {
        id: 'r2',
        levelId: 'l0',
        name: 'Cocina',
        kind: 'kitchen',
        floor: 'tile',
        polygon: square(4, 0),
      },
    ],
    walls: [],
    items: [],
    devices: [
      {
        deviceId: 'd-salon',
        levelId: 'l0',
        position: [2, 1, 2],
        mount: 'floor',
        rotation: 0,
      },
      {
        deviceId: 'd-cocina',
        levelId: 'l0',
        position: [6, 1, 2],
        mount: 'floor',
        rotation: 0,
      },
      {
        deviceId: 'd-fuera',
        levelId: 'l0',
        position: [20, 1, 20],
        mount: 'floor',
        rotation: 0,
      },
    ],
    ...over,
  } as HomeLayoutDoc;
}

describe('displayRooms', () => {
  it('gives each placed device the room it stands in, ordered by name', () => {
    const rooms = displayRooms(doc());
    expect(rooms.get('d-cocina')).toEqual({
      id: 'r2',
      name: 'Cocina',
      order: 0,
    });
    expect(rooms.get('d-salon')).toEqual({ id: 'r1', name: 'Salón', order: 1 });
  });

  it('gives no room to a device outside every room, or not placed', () => {
    const rooms = displayRooms(doc());
    expect(rooms.get('d-fuera')).toBeNull();
    expect(rooms.get('d-sin-colocar')).toBeUndefined();
  });

  it('orders by level from the ground up and names the level when there are several', () => {
    const rooms = displayRooms(
      doc({
        levels: [
          { id: 'l1', name: 'Planta alta', elevation: 3, height: 2.6 },
          { id: 'l0', name: 'Planta baja', elevation: 0, height: 2.6 },
        ],
        rooms: [
          {
            id: 'a',
            levelId: 'l1',
            name: 'Baño',
            kind: 'bathroom',
            floor: 'tile',
            polygon: square(0, 0),
          },
          {
            id: 'b',
            levelId: 'l0',
            name: 'Salón',
            kind: 'living',
            floor: 'wood',
            polygon: square(0, 0),
          },
        ],
        devices: [
          {
            deviceId: 'arriba',
            levelId: 'l1',
            position: [2, 1, 2],
            mount: 'floor',
            rotation: 0,
          },
          {
            deviceId: 'abajo',
            levelId: 'l0',
            position: [2, 1, 2],
            mount: 'floor',
            rotation: 0,
          },
        ],
      }),
    );
    expect(rooms.get('abajo')).toEqual({
      id: 'b',
      name: 'Salón · Planta baja',
      order: 0,
    });
    expect(rooms.get('arriba')).toEqual({
      id: 'a',
      name: 'Baño · Planta alta',
      order: 1,
    });
  });
});
