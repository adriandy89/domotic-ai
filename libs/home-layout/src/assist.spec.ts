/**
 * What the design assistant reads (summarize), checks (checkCoverage) and
 * does with the home's devices (autoPlaceDevices, placeDeviceIn).
 */
import {
  autoPlaceDevices,
  checkCoverage,
  foldName,
  placeDeviceIn,
  roomCandidates,
  roomForName,
  summarize,
  type DeviceInfo,
} from './assist';
import { emptyLayout } from './edit';
import { applyOps } from './ops';
import { packProgram } from './program';
import { roomAt } from './placement';
import type { HomeLayoutDoc } from './types';
import { validateLayout } from './validate';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const SMOKE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const SWITCH = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const PLUG = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const ODD = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';

function flat(): HomeLayoutDoc {
  const doc = emptyLayout('Baja');
  const res = packProgram(doc, [
    {
      name: 'Salón',
      kind: 'living',
      area: 24,
      adjacentTo: ['Pasillo', 'Cocina'],
    },
    { name: 'Cocina', kind: 'kitchen', area: 10 },
    { name: 'Pasillo', kind: 'hall', area: 6 },
    { name: 'Dormitorio', kind: 'bedroom', area: 12, adjacentTo: ['Pasillo'] },
    {
      name: 'Dormitorio 2',
      kind: 'bedroom',
      area: 10,
      adjacentTo: ['Pasillo'],
    },
    { name: 'Baño', kind: 'bathroom', area: 5, adjacentTo: ['Pasillo'] },
  ]);
  if (!res.ok) throw new Error(res.message);
  return applyOps(doc, res.ops).doc;
}

const idOf = (doc: HomeLayoutDoc, name: string) => {
  const room = doc.rooms.find((r) => r.name === name);
  if (!room) throw new Error(name);
  return room.id;
};

const DEVICES: DeviceInfo[] = [
  { id: LIGHT, name: 'Luz salón', kind: 'light' },
  { id: SMOKE, name: 'Detector humo cocina', kind: 'smoke' },
  { id: SWITCH, name: 'Interruptor Dormitorio 2', kind: 'switch' },
  { id: PLUG, name: 'Enchufe dormitorio', kind: 'plug' },
  { id: ODD, name: 'Sensor misterioso', kind: 'motion' },
];

describe('foldName and roomForName', () => {
  it('ignores case and accents', () => {
    expect(foldName('  Luz  SALÓN-1 ')).toBe(' luz salon 1 ');
  });

  it("prefers a room's own name, the longest one", () => {
    const doc = flat();
    expect(roomForName(doc, 'Interruptor Dormitorio 2')).toEqual({
      roomId: idOf(doc, 'Dormitorio 2'),
    });
    expect(roomForName(doc, 'Enchufe dormitorio')).toEqual({
      roomId: idOf(doc, 'Dormitorio'),
    });
  });

  it('falls back to words for a kind of room, in three languages', () => {
    const doc = flat();
    for (const name of ['Kitchen light', 'Lumière cuisine', 'luz cocina']) {
      expect(roomForName(doc, name)).toEqual({ roomId: idOf(doc, 'Cocina') });
    }
  });

  it('says when a name points nowhere or at several rooms', () => {
    const doc = flat();
    expect(roomForName(doc, 'Sensor misterioso')).toEqual({
      reason: 'NO_MATCH',
    });
    // Two bedrooms, named otherwise: "chambre" fits both.
    const renamed = applyOps(doc, [
      {
        op: 'room.update',
        id: idOf(doc, 'Dormitorio'),
        patch: { name: 'Ana' },
      },
      {
        op: 'room.update',
        id: idOf(doc, 'Dormitorio 2'),
        patch: { name: 'Leo' },
      },
    ]).doc;
    expect(roomForName(renamed, 'Lampe chambre')).toEqual({
      reason: 'AMBIGUOUS',
    });
    // Which ones: both bedrooms, not every room.
    expect(roomCandidates(renamed, 'Lampe chambre').map((r) => r.name)).toEqual(
      ['Ana', 'Leo'],
    );
    expect(roomCandidates(doc, 'Sensor misterioso')).toEqual([]);
  });
});

describe('placeDeviceIn', () => {
  it('puts a light on the ceiling inside the room', () => {
    const doc = flat();
    const room = idOf(doc, 'Salón');
    const p = placeDeviceIn(doc, room, LIGHT, 'light');
    expect(p).toMatchObject({
      deviceId: LIGHT,
      mount: 'ceiling',
      levelId: 'l0',
    });
    expect(p?.position[1]).toBeCloseTo(2.55);
    expect(roomAt(doc, 'l0', [p!.position[0], p!.position[2]])).toBe(room);
  });

  it('hangs a switch on a wall face, at 1.1 m, facing into the room', () => {
    const doc = flat();
    const room = idOf(doc, 'Dormitorio');
    const p = placeDeviceIn(doc, room, SWITCH, 'switch');
    expect(p).toMatchObject({ mount: 'wall' });
    expect(p?.position[1]).toBe(1.1);
    expect(roomAt(doc, 'l0', [p!.position[0], p!.position[2]])).toBe(room);
  });

  it('is null for a room that does not exist', () => {
    expect(placeDeviceIn(flat(), 'nope', LIGHT, 'light')).toBeNull();
  });
});

describe('autoPlaceDevices', () => {
  it('places the devices their names point at and lists the rest', () => {
    const doc = flat();
    const res = autoPlaceDevices(doc, DEVICES);
    expect(res.placed).toEqual([
      { deviceId: LIGHT, roomId: idOf(doc, 'Salón') },
      { deviceId: SMOKE, roomId: idOf(doc, 'Cocina') },
      { deviceId: SWITCH, roomId: idOf(doc, 'Dormitorio 2') },
      { deviceId: PLUG, roomId: idOf(doc, 'Dormitorio') },
    ]);
    expect(res.unmatched).toEqual([
      { deviceId: ODD, name: 'Sensor misterioso', reason: 'NO_MATCH' },
    ]);
    const applied = applyOps(doc, res.ops);
    expect(applied.results.every((r) => r.ok)).toBe(true);
    expect(validateLayout(applied.doc, { warnings: false }).ok).toBe(true);
    // Each lands in its room.
    for (const { deviceId, roomId } of res.placed) {
      const d = applied.doc.devices.find((x) => x.deviceId === deviceId)!;
      expect(roomAt(applied.doc, 'l0', [d.position[0], d.position[2]])).toBe(
        roomId,
      );
    }
  });

  it('leaves devices already placed where they are', () => {
    const doc = flat();
    const once = applyOps(doc, autoPlaceDevices(doc, DEVICES).ops).doc;
    expect(autoPlaceDevices(once, DEVICES).ops).toEqual([]);
  });

  it('spreads several devices of one room apart', () => {
    const doc = flat();
    const lamps: DeviceInfo[] = [
      { id: LIGHT, name: 'Luz salón 1', kind: 'light' },
      { id: SMOKE, name: 'Luz salón 2', kind: 'light' },
    ];
    const res = autoPlaceDevices(doc, lamps);
    const [a, b] = res.ops.map((o) =>
      o.op === 'device.place' ? o.placement.position : null,
    );
    expect(a).not.toEqual(b);
  });
});

describe('checkCoverage', () => {
  it('lists what each room usually has and lacks', () => {
    const doc = flat();
    const gaps = checkCoverage(doc, DEVICES);
    const of = (name: string) =>
      gaps.filter((g) => g.roomName === name).map((g) => g.need);
    expect(of('Salón')).toEqual(['light', 'smoke', 'motion']);
    expect(of('Pasillo')).toEqual(['light', 'smoke', 'motion']);
    expect(of('Baño')).toEqual(['light']);
  });

  it('counts the devices placed in the room', () => {
    const doc = flat();
    const placed = applyOps(doc, autoPlaceDevices(doc, DEVICES).ops).doc;
    const gaps = checkCoverage(placed, DEVICES);
    const of = (name: string) =>
      gaps.filter((g) => g.roomName === name).map((g) => g.need);
    expect(of('Salón')).toEqual(['smoke', 'motion']);
    expect(of('Cocina')).toEqual(['light']);
  });
});

describe('summarize', () => {
  it('describes rooms, neighbours, free walls and devices', () => {
    const doc = flat();
    const placed = applyOps(doc, autoPlaceDevices(doc, DEVICES).ops).doc;
    const digest = summarize(placed, DEVICES);
    expect(digest.totals).toMatchObject({ rooms: 6, placedDevices: 4 });
    expect(digest.totals.area).toBeCloseTo(67, 0);
    const salon = digest.rooms.find((r) => r.name === 'Salón')!;
    expect(salon.kind).toBe('living');
    expect(salon.area).toBeCloseTo(24, 0);
    expect(salon.devices).toEqual([
      { id: LIGHT, name: 'Luz salón', kind: 'light' },
    ]);
    const hall = idOf(placed, 'Pasillo');
    expect(salon.neighbours).toContainEqual({ id: hall, door: true });
    expect(Object.keys(salon.freeWall).sort()).toEqual(['e', 'n', 's', 'w']);
    expect(salon.openings.some((o) => o.kind === 'door')).toBe(true);
    expect(digest.unplacedDevices).toEqual([
      { id: ODD, name: 'Sensor misterioso', kind: 'motion' },
    ]);
  });

  it('cuts long device names', () => {
    const digest = summarize(emptyLayout('Baja'), [
      { id: LIGHT, name: 'x'.repeat(200), kind: 'light' },
    ]);
    expect(digest.unplacedDevices[0].name.length).toBeLessThanOrEqual(40);
  });

  it('describes an empty home', () => {
    expect(summarize(emptyLayout('Baja'), [])).toEqual({
      levels: [{ id: 'l0', name: 'Baja', elevation: 0, height: 2.6 }],
      rooms: [],
      unplacedDevices: [],
      totals: { rooms: 0, area: 0, items: 0, placedDevices: 0 },
    });
  });
});
