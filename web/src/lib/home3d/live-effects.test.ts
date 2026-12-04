import { describe, expect, it } from 'vitest';
import type {
  DevicePlacement,
  HomeLayoutDoc,
  Vec2,
} from '../../vendor/home-layout';
import { bin, zigbeeDevice } from '../../test/device-fixtures';
import { liveEffects } from './live-effects';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const square = (x: number, z: number, s: number): Vec2[] => [
  [x, z],
  [x + s, z],
  [x + s, z + s],
  [x, z + s],
];

const doc = (devices: DevicePlacement[]): HomeLayoutDoc =>
  ({
    schemaVersion: 1,
    levels: [
      { id: 'l0', name: 'G', elevation: 0, height: 2.6 },
      { id: 'l1', name: 'F', elevation: 2.8, height: 2.6 },
    ],
    rooms: [
      {
        id: 'r1',
        levelId: 'l0',
        name: 'A',
        kind: 'living',
        polygon: square(0, 0, 4),
        floor: 'wood',
      },
      {
        id: 'r2',
        levelId: 'l0',
        name: 'B',
        kind: 'kitchen',
        polygon: square(4, 0, 4),
        floor: 'tile',
      },
      {
        id: 'r3',
        levelId: 'l1',
        name: 'C',
        kind: 'bedroom',
        polygon: square(0, 0, 4),
        floor: 'wood',
      },
    ],
    walls: [
      {
        id: 'w1',
        levelId: 'l0',
        a: [0, 4],
        b: [8, 4],
        thickness: 0.25,
        openings: [
          {
            id: 'door-a',
            kind: 'door',
            offset: 1,
            width: 0.9,
            height: 2.1,
            sill: 0,
          },
          {
            id: 'win-a',
            kind: 'window',
            offset: 2.5,
            width: 1,
            height: 1.2,
            sill: 0.9,
          },
          {
            id: 'door-b',
            kind: 'door',
            offset: 6,
            width: 0.9,
            height: 2.1,
            sill: 0,
          },
        ],
      },
    ],
    items: [],
    devices,
  }) as HomeLayoutDoc;

const at = (
  n: number,
  levelId: string,
  x: number,
  z: number,
): DevicePlacement => ({
  deviceId: uuid(n),
  levelId,
  position: [x, 2, z],
  mount: 'wall',
  rotation: 0,
});

const contact = (n: number) =>
  zigbeeDevice(uuid(n), [bin('contact', false, true)]);
const smoke = (n: number) => zigbeeDevice(uuid(n), [bin('smoke', true, false)]);
const motion = (n: number) =>
  zigbeeDevice(uuid(n), [bin('occupancy', true, false)]);
const byId = (...list: ReturnType<typeof contact>[]) =>
  Object.fromEntries(list.map((d) => [d.id, d]));
const dataOf = (entries: Record<number, Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(entries).map(([n, data]) => [uuid(Number(n)), { data }]),
  );

describe('liveEffects', () => {
  it('opens the nearest door of an open contact, not a window', () => {
    const d = doc([at(1, 'l0', 1.5, 3.9)]);
    const fx = liveEffects(
      d,
      'l0',
      byId(contact(1)),
      dataOf({ 1: { contact: false } }),
    );
    expect([...fx.openDoors]).toEqual(['door-a']);
  });

  it('keeps doors shut when the contact is closed or too far', () => {
    const closed = liveEffects(
      doc([at(1, 'l0', 1.5, 3.9)]),
      'l0',
      byId(contact(1)),
      dataOf({ 1: { contact: true } }),
    );
    expect(closed.openDoors.size).toBe(0);
    const far = liveEffects(
      doc([at(1, 'l0', 3, 1)]),
      'l0',
      byId(contact(1)),
      dataOf({ 1: { contact: false } }),
    );
    expect(far.openDoors.size).toBe(0);
  });

  it('tints the room of a smoke alarm and marks rooms with motion', () => {
    const d = doc([at(2, 'l0', 6, 1), at(3, 'l0', 1, 1)]);
    const fx = liveEffects(
      d,
      'l0',
      byId(smoke(2), motion(3)),
      dataOf({ 2: { smoke: true }, 3: { occupancy: true } }),
    );
    expect([...fx.alertRooms]).toEqual(['r2']);
    expect([...fx.motionRooms]).toEqual(['r1']);
  });

  it('only looks at the level asked for', () => {
    const d = doc([at(2, 'l1', 1, 1)]);
    const fx = liveEffects(
      d,
      'l0',
      byId(smoke(2)),
      dataOf({ 2: { smoke: true } }),
    );
    expect(fx.alertRooms.size).toBe(0);
    expect(
      liveEffects(d, 'l1', byId(smoke(2)), dataOf({ 2: { smoke: true } }))
        .alertRooms,
    ).toEqual(new Set(['r3']));
  });

  it('ignores placements of unknown devices and devices without data', () => {
    const d = doc([at(1, 'l0', 1.5, 3.9), at(9, 'l0', 1, 1)]);
    const fx = liveEffects(d, 'l0', byId(contact(1)), {});
    expect(fx.openDoors.size + fx.alertRooms.size + fx.motionRooms.size).toBe(
      0,
    );
  });
});
