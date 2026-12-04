import {
  deviceRooms,
  layoutBounds,
  mountFor,
  projectPlanPlacement,
  roomAt,
} from './placement';
import { DEVICE_KINDS } from './types';
import type { HomeLayoutDoc, Room } from './types';

const room = (
  id: string,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  levelId = 'l0',
): Room => ({
  id,
  levelId,
  name: id,
  kind: 'other',
  floor: 'wood',
  polygon: [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ],
});

const doc = (rooms: Room[]): HomeLayoutDoc => ({
  schemaVersion: 1,
  levels: [
    { id: 'l0', name: 'Ground', elevation: 0, height: 2.6 },
    { id: 'l1', name: 'First', elevation: 2.8, height: 2.5 },
  ],
  rooms,
  walls: [],
  items: [],
  devices: [],
});

describe('mountFor', () => {
  it.each(DEVICE_KINDS.map((k) => [k]))(
    'gives %s a mount within the level',
    (kind) => {
      const m = mountFor(kind, 2.6);
      expect(['ceiling', 'wall', 'floor', 'surface']).toContain(m.mount);
      expect(m.height).toBeGreaterThan(0);
      expect(m.height).toBeLessThan(2.6);
    },
  );

  it('puts lights and smoke detectors on the ceiling of the level', () => {
    expect(mountFor('light', 2.6)).toEqual({ mount: 'ceiling', height: 2.55 });
    expect(mountFor('smoke', 3)).toEqual({ mount: 'ceiling', height: 2.95 });
  });

  it('puts switches at hand height and plugs low on the wall', () => {
    expect(mountFor('switch', 2.6)).toEqual({ mount: 'wall', height: 1.1 });
    expect(mountFor('plug', 2.6)).toEqual({ mount: 'wall', height: 0.3 });
  });

  it('falls back to a surface for unknown kinds', () => {
    expect(mountFor('teleporter', 2.6)).toEqual({
      mount: 'surface',
      height: 0.8,
    });
    expect(mountFor(undefined, 2.6)).toEqual({ mount: 'surface', height: 0.8 });
  });

  it('never goes above a low ceiling', () => {
    expect(mountFor('motion', 2).height).toBeLessThanOrEqual(1.95);
  });
});

describe('layoutBounds', () => {
  it('bounds the rooms of one level', () => {
    const d = doc([
      room('a', 0, 0, 4, 4),
      room('b', 4, 1, 9, 3),
      room('c', 0, 0, 2, 2, 'l1'),
    ]);
    expect(layoutBounds(d, 'l0')).toEqual({
      minX: 0,
      minZ: 0,
      maxX: 9,
      maxZ: 4,
    });
    expect(layoutBounds(d, 'l1')).toEqual({
      minX: 0,
      minZ: 0,
      maxX: 2,
      maxZ: 2,
    });
  });

  it('is null for an empty level', () => {
    expect(layoutBounds(doc([]), 'l0')).toBeNull();
  });
});

describe('projectPlanPlacement', () => {
  const bounds = { minX: 1, minZ: 2, maxX: 11, maxZ: 8 };

  it('maps the plan corners and centre onto the bounds', () => {
    expect(projectPlanPlacement({ x: 0, y: 0 }, bounds)).toEqual([1, 2]);
    expect(projectPlanPlacement({ x: 100, y: 100 }, bounds)).toEqual([11, 8]);
    expect(projectPlanPlacement({ x: 50, y: 50 }, bounds)).toEqual([6, 5]);
  });

  it('clamps positions outside 0-100', () => {
    expect(projectPlanPlacement({ x: -20, y: 140 }, bounds)).toEqual([1, 8]);
  });

  it('refuses non-numeric positions', () => {
    expect(projectPlanPlacement({ x: Number.NaN, y: 10 }, bounds)).toBeNull();
    expect(projectPlanPlacement({ x: null, y: 10 }, bounds)).toBeNull();
  });
});

describe('roomAt', () => {
  const d = doc([
    room('b', 4, 0, 8, 4),
    room('a', 0, 0, 4, 4),
    room('c', 0, 0, 4, 4, 'l1'),
  ]);

  it('finds the room a point is in, on its level', () => {
    expect(roomAt(d, 'l0', [6, 2])).toBe('b');
    expect(roomAt(d, 'l1', [1, 1])).toBe('c');
  });

  it('settles a point on a shared wall by id', () => {
    expect(roomAt(d, 'l0', [4, 2])).toBe('a');
  });

  it('is null outside every room', () => {
    expect(roomAt(d, 'l0', [20, 20])).toBeNull();
    expect(roomAt(d, 'l9', [1, 1])).toBeNull();
  });
});

describe('deviceRooms', () => {
  const place = (deviceId: string, levelId: string, x: number, z: number) => ({
    deviceId,
    levelId,
    position: [x, 1, z] as [number, number, number],
    mount: 'wall' as const,
    rotation: 0,
  });

  it('gives the room of every placed device, on its own level', () => {
    const d = {
      ...doc([
        room('b', 4, 0, 8, 4),
        room('a', 0, 0, 4, 4),
        room('c', 0, 0, 4, 4, 'l1'),
      ]),
      devices: [
        place('d1', 'l0', 6, 2),
        place('d2', 'l1', 1, 1),
        place('d3', 'l0', 20, 20),
        place('d4', 'l0', 4, 2),
      ],
    };
    expect(deviceRooms(d)).toEqual(
      new Map([
        ['d1', 'b'],
        ['d2', 'c'],
        ['d3', null],
        ['d4', 'a'],
      ]),
    );
  });
});
