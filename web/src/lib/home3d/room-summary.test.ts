import { describe, expect, it } from 'vitest';
import type { Device, DeviceExpose } from '../../store/useDevicesStore';
import type {
  DevicePlacement,
  HomeLayoutDoc,
  Vec2,
} from '../../vendor/home-layout';
import { bin, num, zigbeeDevice } from '../../test/device-fixtures';
import {
  allOffCommands,
  devicesInRoom,
  groupByRoom,
  roomSummary,
} from './room-summary';

const square = (x: number, z: number, s: number): Vec2[] => [
  [x, z],
  [x + s, z],
  [x + s, z + s],
  [x, z + s],
];

const doc = (devices: DevicePlacement[]): HomeLayoutDoc =>
  ({
    schemaVersion: 1,
    levels: [{ id: 'l0', name: 'G', elevation: 0, height: 2.6 }],
    rooms: [
      {
        id: 'r1',
        levelId: 'l0',
        name: 'Living',
        kind: 'living',
        polygon: square(0, 0, 4),
        floor: 'wood',
      },
      {
        id: 'r2',
        levelId: 'l0',
        name: 'Bed',
        kind: 'bedroom',
        polygon: square(4, 0, 3),
        floor: 'wood',
      },
    ],
    walls: [],
    items: [],
    devices,
  }) as HomeLayoutDoc;

const at = (deviceId: string, x: number, z: number): DevicePlacement => ({
  deviceId,
  levelId: 'l0',
  position: [x, 1, z],
  mount: 'wall',
  rotation: 0,
});

const wrapper = (type: string, features: DeviceExpose[]): DeviceExpose => ({
  type,
  name: type,
  property: '',
  label: type,
  access: 7,
  features,
});
const lamp = (id: string) =>
  zigbeeDevice(id, [wrapper('light', [bin('state', 'ON', 'OFF', 7)])]);
const plug = (id: string) =>
  zigbeeDevice(id, [wrapper('switch', [bin('state', 'ON', 'OFF', 7)])]);
const thermo = (id: string) =>
  zigbeeDevice(id, [num('temperature', '°C'), num('humidity', '%')]);
const lock = (id: string) =>
  zigbeeDevice(id, [wrapper('lock', [bin('state', 'LOCK', 'UNLOCK', 7)])]);

const byId = (...list: Device[]) =>
  Object.fromEntries(list.map((d) => [d.id, d]));
const dataOf = (entries: Record<string, Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(entries).map(([id, data]) => [id, { data }]),
  );

describe('devicesInRoom', () => {
  it('keeps the placements inside the room, on its level', () => {
    const d = doc([at('a', 1, 1), at('b', 5, 1), at('c', 2, 3)]);
    expect(devicesInRoom(d, 'r1').map((p) => p.deviceId)).toEqual(['a', 'c']);
    expect(devicesInRoom(d, 'r2').map((p) => p.deviceId)).toEqual(['b']);
    expect(devicesInRoom(d, 'nope')).toEqual([]);
  });
});

describe('roomSummary', () => {
  it('averages temperature and humidity of the room only', () => {
    const d = doc([at('t1', 1, 1), at('t2', 3, 3), at('t3', 5, 1)]);
    const devices = byId(thermo('t1'), thermo('t2'), thermo('t3'));
    const data = dataOf({
      t1: { temperature: 20, humidity: 40 },
      t2: { temperature: 21.5, humidity: 50 },
      t3: { temperature: 30, humidity: 90 },
    });
    const s = roomSummary(d, 'r1', devices, data);
    expect(s?.area).toBe(16);
    expect(s?.avgTemp).toBe(20.8); // 20.75 rounds up
    expect(s?.avgHumidity).toBe(45);
    expect(s?.deviceIds).toEqual(['t1', 't2']);
  });

  it('has no averages and no toggles for a room with no sensors', () => {
    const s = roomSummary(doc([]), 'r2', {}, {});
    expect(s).toMatchObject({
      area: 9,
      avgTemp: null,
      avgHumidity: null,
      deviceIds: [],
      toggles: [],
    });
  });

  it('offers only lights as toggles: never plugs, relays or locks', () => {
    // A relay can drive a maglock, a gate or the fridge: a one-click "off"
    // for the whole room must not reach it (security review, 2026-12-04).
    const maglock = zigbeeDevice(
      'm',
      [wrapper('switch', [bin('state', 'ON', 'OFF', 7)])],
      { name: 'Electroimán portal' },
    );
    const d = doc([at('l', 1, 1), at('p', 2, 2), at('k', 3, 1), at('m', 1, 3)]);
    const devices = byId(lamp('l'), plug('p'), lock('k'), maglock);
    const data = dataOf({
      l: { state: 'ON' },
      p: { state: 'ON' },
      k: { state: 'UNLOCK' },
      m: { state: 'ON' },
    });
    const s = roomSummary(d, 'r1', devices, data);
    expect(s?.toggles.map((t) => t.deviceId)).toEqual(['l']);
    expect(allOffCommands(s!.toggles)).toEqual([
      { deviceId: 'l', command: { state: 'OFF' } },
    ]);
  });

  it('ignores placements of devices that no longer exist', () => {
    const s = roomSummary(doc([at('ghost', 1, 1)]), 'r1', {}, {});
    expect(s?.deviceIds).toEqual([]);
  });

  it('is null for an unknown room', () => {
    expect(roomSummary(doc([]), 'nope', {}, {})).toBeNull();
  });
});

describe('allOffCommands', () => {
  it('sends the off value only to lights that are on', () => {
    const d = doc([at('l', 1, 1), at('l2', 2, 2)]);
    const devices = byId(lamp('l'), lamp('l2'));
    const data = dataOf({ l: { state: 'ON' }, l2: { state: 'OFF' } });
    const s = roomSummary(d, 'r1', devices, data);
    expect(allOffCommands(s!.toggles)).toEqual([
      { deviceId: 'l', command: { state: 'OFF' } },
    ]);
  });

  it('sends nothing when every light is already off or unknown', () => {
    const d = doc([at('l', 1, 1), at('l2', 2, 2)]);
    const devices = byId(lamp('l'), lamp('l2'));
    const data = dataOf({ l: { state: 'OFF' }, l2: {} });
    const s = roomSummary(d, 'r1', devices, data);
    expect(allOffCommands(s!.toggles)).toEqual([]);
  });
});

describe('groupByRoom', () => {
  it('groups placed devices by room, then the rest as unplaced', () => {
    const d = doc([
      at('a', 1, 1),
      at('b', 5, 1),
      at('c', 2, 3),
      at('x', 50, 50),
    ]);
    const { rooms, unplaced } = groupByRoom(d, ['a', 'b', 'c', 'x', 'u']);
    expect(rooms).toEqual([
      { roomId: 'r1', levelId: 'l0', deviceIds: ['a', 'c'] },
      { roomId: 'r2', levelId: 'l0', deviceIds: ['b'] },
      // Placed, but outside every room: grouped by level.
      { roomId: null, levelId: 'l0', deviceIds: ['x'] },
    ]);
    expect(unplaced).toEqual(['u']);
  });

  it('leaves out placements of devices not asked for', () => {
    const d = doc([at('a', 1, 1), at('gone', 2, 2)]);
    expect(groupByRoom(d, ['a']).rooms).toEqual([
      { roomId: 'r1', levelId: 'l0', deviceIds: ['a'] },
    ]);
  });
});
