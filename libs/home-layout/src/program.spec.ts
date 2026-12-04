/**
 * packProgram: the assistant describes the rooms of a home, the solver lays
 * them out (rooms, walls, doors, windows) deterministically.
 */
import { emptyLayout } from './edit';
import { polygonArea } from './geometry';
import { applyOps } from './ops';
import {
  openingBetween,
  openingOutside,
  packProgram,
  type ProgramRoom,
} from './program';
import { validateLayout } from './validate';
import { wallsAlongRoom } from './walls';
import type { HomeLayoutDoc } from './types';

const FLAT: ProgramRoom[] = [
  {
    name: 'Salón',
    kind: 'living',
    area: 24,
    adjacentTo: ['Cocina', 'Pasillo'],
  },
  { name: 'Cocina', kind: 'kitchen', area: 10 },
  { name: 'Pasillo', kind: 'hall', area: 6 },
  { name: 'Dormitorio', kind: 'bedroom', area: 12, adjacentTo: ['Pasillo'] },
  { name: 'Dormitorio 2', kind: 'bedroom', area: 10, adjacentTo: ['Pasillo'] },
  { name: 'Baño', kind: 'bathroom', area: 5, adjacentTo: ['Pasillo'] },
];

function laidOut(program: ProgramRoom[], doc = emptyLayout('Baja')) {
  const res = packProgram(doc, program);
  if (!res.ok) throw new Error(res.message);
  const applied = applyOps(doc, res.ops);
  expect(applied.results.every((r) => r.ok)).toBe(true);
  return { res, doc: applied.doc };
}

const roomNamed = (doc: HomeLayoutDoc, name: string) => {
  const room = doc.rooms.find((r) => r.name === name);
  if (!room) throw new Error(`no room ${name}`);
  return room;
};

/** Doors on a wall both rooms lie along. */
function doorsBetween(doc: HomeLayoutDoc, a: string, b: string) {
  const wa = new Set(wallsAlongRoom(roomNamed(doc, a), doc.walls));
  const wb = new Set(wallsAlongRoom(roomNamed(doc, b), doc.walls));
  return doc.walls
    .filter((w) => wa.has(w.id) && wb.has(w.id))
    .flatMap((w) => w.openings.filter((o) => o.kind === 'door'));
}

describe('packProgram', () => {
  it('lays out a 2-bedroom flat that validates, near the areas asked for', () => {
    const { res, doc } = laidOut(FLAT);
    expect(validateLayout(doc, { warnings: false }).ok).toBe(true);
    expect(doc.rooms.map((r) => r.name).sort()).toEqual(
      FLAT.map((r) => r.name).sort(),
    );
    for (const spec of FLAT) {
      const area = polygonArea(roomNamed(doc, spec.name).polygon);
      expect(Math.abs(area - spec.area) / spec.area).toBeLessThanOrEqual(0.15);
    }
    if (!res.ok) throw new Error('unreachable');
    expect(res.rooms).toHaveLength(6);
    // Wet rooms get tiles.
    expect(roomNamed(doc, 'Baño').floor).toBe('tile');
    expect(roomNamed(doc, 'Salón').floor).toBe('wood');
  });

  it('opens a door on the wall of each pair of neighbours asked for', () => {
    const { res, doc } = laidOut(FLAT);
    if (!res.ok) throw new Error('unreachable');
    const asked: [string, string][] = [
      ['Salón', 'Cocina'],
      ['Salón', 'Pasillo'],
      ['Dormitorio', 'Pasillo'],
      ['Dormitorio 2', 'Pasillo'],
      ['Baño', 'Pasillo'],
    ];
    // The hall is a corridor: every room asked for opens onto it.
    expect(res.unmet).toEqual([]);
    for (const [a, b] of asked) {
      expect(doorsBetween(doc, a, b).length).toBeGreaterThan(0);
    }
  });

  it('gives the home an entrance on an outside wall', () => {
    const { doc } = laidOut(FLAT);
    const outside = doc.walls.filter(
      (w) =>
        doc.rooms.filter((r) => wallsAlongRoom(r, [w]).length > 0).length === 1,
    );
    expect(outside.some((w) => w.openings.some((o) => o.kind === 'door'))).toBe(
      true,
    );
    // And windows where people live.
    const windows = doc.walls.flatMap((w) =>
      w.openings.filter((o) => o.kind === 'window'),
    );
    expect(windows.length).toBeGreaterThanOrEqual(3);
  });

  it('connects every room by doors even when no neighbours are given', () => {
    const plain: ProgramRoom[] = FLAT.map(({ name, kind, area }) => ({
      name,
      kind,
      area,
    }));
    const { doc } = laidOut(plain);
    // Walk the rooms through their doors from the first one.
    const reach = new Set([doc.rooms[0].id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const a of doc.rooms) {
        for (const b of doc.rooms) {
          if (reach.has(a.id) === reach.has(b.id) || a.id === b.id) continue;
          if (doorsBetween(doc, a.name, b.name).length > 0) {
            reach.add(a.id);
            reach.add(b.id);
            grew = true;
          }
        }
      }
    }
    expect(reach.size).toBe(doc.rooms.length);
  });

  it('gives the same ops for the same programme', () => {
    const doc = emptyLayout('Baja');
    expect(packProgram(doc, FLAT)).toEqual(packProgram(doc, FLAT));
  });

  it('puts a new programme east of the rooms already on the level', () => {
    const first = laidOut(FLAT).doc;
    const { doc } = laidOut(
      [{ name: 'Estudio', kind: 'office', area: 9 }],
      first,
    );
    const maxX = Math.max(
      ...first.rooms.flatMap((r) => r.polygon.map((p) => p[0])),
    );
    const office = roomNamed(doc, 'Estudio');
    expect(Math.min(...office.polygon.map((p) => p[0]))).toBeGreaterThan(maxX);
  });

  it.each<[string, ProgramRoom[]]>([
    ['no rooms', []],
    [
      'too many rooms',
      Array.from({ length: 13 }, (_, i) => ({
        name: `R${i}`,
        kind: 'other' as const,
        area: 4,
      })),
    ],
    ['a tiny room', [{ name: 'A', kind: 'toilet', area: 1 }]],
    ['a huge room', [{ name: 'A', kind: 'living', area: 500 }]],
    ['an unknown kind', [{ name: 'A', kind: 'dungeon' as never, area: 9 }]],
    [
      'two rooms with one name',
      [
        { name: 'A', kind: 'office', area: 9 },
        { name: ' A ', kind: 'office', area: 9 },
      ],
    ],
    [
      'a neighbour that is not there',
      [{ name: 'A', kind: 'office', area: 9, adjacentTo: ['B'] }],
    ],
  ])('refuses %s', (_, program) => {
    expect(packProgram(emptyLayout('Baja'), program)).toMatchObject({
      ok: false,
      code: 'INVALID_PROGRAM',
    });
  });

  it('refuses a level that does not exist', () => {
    expect(
      packProgram(emptyLayout('Baja'), FLAT, { levelId: 'l9' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('lays out a studio and a large house too', () => {
    const studio = laidOut([
      { name: 'Estudio', kind: 'living', area: 25, adjacentTo: ['Baño'] },
      { name: 'Baño', kind: 'bathroom', area: 4 },
    ]).doc;
    expect(validateLayout(studio, { warnings: false }).ok).toBe(true);
    const house = laidOut([
      { name: 'Hall', kind: 'hall', area: 10 },
      { name: 'Living', kind: 'living', area: 35, adjacentTo: ['Hall'] },
      { name: 'Kitchen', kind: 'kitchen', area: 15, adjacentTo: ['Living'] },
      { name: 'Dining', kind: 'dining', area: 14, adjacentTo: ['Kitchen'] },
      { name: 'Bed 1', kind: 'bedroom', area: 16, adjacentTo: ['Hall'] },
      { name: 'Bed 2', kind: 'bedroom', area: 12, adjacentTo: ['Hall'] },
      { name: 'Bed 3', kind: 'bedroom', area: 11, adjacentTo: ['Hall'] },
      { name: 'Bath', kind: 'bathroom', area: 6, adjacentTo: ['Hall'] },
      { name: 'WC', kind: 'toilet', area: 3, adjacentTo: ['Hall'] },
      { name: 'Laundry', kind: 'laundry', area: 5, adjacentTo: ['Kitchen'] },
      { name: 'Garage', kind: 'garage', area: 20 },
    ]).doc;
    expect(validateLayout(house, { warnings: false }).ok).toBe(true);
    expect(house.rooms).toHaveLength(11);
  });

  it('finds a wall for a door between neighbours, and an outside one for a window', () => {
    const { doc } = laidOut(FLAT);
    const door = { kind: 'door' as const, width: 0.8, height: 2.1, sill: 0 };
    const salon = roomNamed(doc, 'Salón').id;
    const hall = roomNamed(doc, 'Pasillo').id;
    const kitchen = roomNamed(doc, 'Cocina').id;
    const bath = roomNamed(doc, 'Baño').id;
    const bedroom = roomNamed(doc, 'Dormitorio').id;
    // The kitchen and the bathroom share a wall with no door yet.
    const between = openingBetween(doc, kitchen, bath, door);
    expect(between).toMatchObject({ op: 'opening.add', opening: door });
    expect(applyOps(doc, [between!]).results[0].ok).toBe(true);
    // The hall already has its door to the living room: no room for another.
    expect(openingBetween(doc, salon, hall, door)).toBeNull();
    // The bedroom and the kitchen do not touch.
    expect(openingBetween(doc, bedroom, kitchen, door)).toBeNull();
    const window = {
      kind: 'window' as const,
      width: 1.2,
      height: 1.2,
      sill: 0.9,
    };
    const east = openingOutside(doc, salon, window, 'e');
    expect(east).not.toBeNull();
    expect(applyOps(doc, [east!]).results[0].ok).toBe(true);
    // The hall has no outside wall facing east (the living room is there).
    expect(openingOutside(doc, hall, window, 'e')).toBeNull();
    expect(openingOutside(doc, 'nope', window)).toBeNull();
  });
});
