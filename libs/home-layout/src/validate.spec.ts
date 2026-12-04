import type {
  FloorMaterial,
  HomeLayoutDoc,
  Mount,
  OpeningKind,
  RoomKind,
} from './types';
import { migrateLayout, validateLayout } from './validate';

const DEVICE = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

/** A small valid home: one 4×4 room with its four walls and a door. */
function minimalDoc(): HomeLayoutDoc {
  return {
    schemaVersion: 1,
    levels: [{ id: 'l0', name: 'Ground floor', elevation: 0, height: 2.6 }],
    rooms: [
      {
        id: 'r1',
        levelId: 'l0',
        name: 'Living room',
        kind: 'living',
        polygon: [
          [0, 0],
          [4, 0],
          [4, 4],
          [0, 4],
        ],
        floor: 'wood',
      },
    ],
    walls: [
      {
        id: 'w1',
        levelId: 'l0',
        a: [0, 0],
        b: [4, 0],
        thickness: 0.25,
        openings: [
          {
            id: 'o1',
            kind: 'door',
            offset: 1,
            width: 0.9,
            height: 2.1,
            sill: 0,
            hinge: 'left',
          },
        ],
      },
      {
        id: 'w2',
        levelId: 'l0',
        a: [4, 0],
        b: [4, 4],
        thickness: 0.25,
        openings: [],
      },
      {
        id: 'w3',
        levelId: 'l0',
        a: [4, 4],
        b: [0, 4],
        thickness: 0.25,
        openings: [],
      },
      {
        id: 'w4',
        levelId: 'l0',
        a: [0, 4],
        b: [0, 0],
        thickness: 0.25,
        openings: [],
      },
    ],
    items: [
      {
        id: 'i1',
        levelId: 'l0',
        catalogId: 'sofa-3',
        position: [2, 0, 3.4],
        rotation: 180,
      },
    ],
    devices: [
      {
        deviceId: DEVICE,
        levelId: 'l0',
        position: [2, 2.55, 2],
        mount: 'ceiling',
        rotation: 0,
      },
    ],
  };
}

/** The codes of a refused document (fails the test if it was accepted). */
function codesOf(input: unknown): string[] {
  const r = validateLayout(input);
  if (r.ok) throw new Error('expected the document to be refused');
  return r.errors.map((e) => e.code);
}

describe('validateLayout', () => {
  it('accepts a minimal valid home and returns it typed', () => {
    const doc = minimalDoc();
    const r = validateLayout(doc);
    expect(r).toMatchObject({ ok: true, warnings: [] });
    if (r.ok) expect(r.doc).toBe(doc);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'layout'],
    ['a number', 1],
  ])('refuses %s as a document', (_label, input) => {
    expect(codesOf(input)).toEqual(['NOT_OBJECT']);
  });

  it('refuses unknown keys at the root and inside entities', () => {
    const base = minimalDoc();
    const doc = {
      ...base,
      extra: true,
      rooms: [{ ...base.rooms[0], color: '#ffffff' }],
    };
    expect(codesOf(doc)).toEqual(['UNKNOWN_KEY', 'UNKNOWN_KEY']);
  });

  it('refuses a missing collection', () => {
    const doc: Partial<HomeLayoutDoc> = minimalDoc();
    delete doc.items;
    expect(codesOf(doc)).toContain('MISSING_FIELD');
  });

  it('refuses any schemaVersion but 1 (never coerces)', () => {
    const doc = { ...minimalDoc(), schemaVersion: 2 };
    expect(codesOf(doc)).toEqual(['UNSUPPORTED_VERSION']);
  });

  it('refuses unknown room kinds, floors, catalog ids, mounts and opening kinds', () => {
    const doc = minimalDoc();
    doc.rooms[0].kind = 'dungeon' as RoomKind;
    doc.rooms[0].floor = 'lava' as FloorMaterial;
    doc.items[0].catalogId = 'xyz';
    doc.devices[0].mount = 'orbit' as Mount;
    doc.walls[0].openings[0].kind = 'portal' as OpeningKind;
    expect(codesOf(doc).sort()).toEqual(
      [
        'INVALID_ENUM',
        'INVALID_ENUM',
        'INVALID_ENUM',
        'INVALID_ENUM',
        'UNKNOWN_CATALOG_ID',
      ].sort(),
    );
  });

  it('refuses references to a level that does not exist', () => {
    const doc = minimalDoc();
    doc.items[0].levelId = 'l9';
    expect(codesOf(doc)).toEqual(['UNKNOWN_REFERENCE']);
  });

  it('refuses duplicate ids and malformed ids', () => {
    const doc = minimalDoc();
    doc.walls[1].id = 'w1';
    doc.items[0].id = 'Sofa 1';
    expect(codesOf(doc).sort()).toEqual(['DUPLICATE_ID', 'INVALID_ID']);
  });

  it('refuses device ids that are not UUIDs, and the same device twice', () => {
    const doc = minimalDoc();
    doc.devices.push({ ...doc.devices[0] });
    expect(codesOf(doc)).toEqual(['DUPLICATE_ID']);
    const bad = minimalDoc();
    bad.devices[0].deviceId = 'kitchen-light';
    expect(codesOf(bad)).toEqual(['INVALID_ID']);
  });

  it('refuses non-finite and out-of-range numbers', () => {
    const doc = minimalDoc();
    doc.items[0].position = [Number.NaN, 0, 1];
    doc.devices[0].position = [101, 0, 0];
    doc.walls[0].thickness = 1;
    doc.levels[0].height = Infinity;
    expect(codesOf(doc).every((c) => c === 'OUT_OF_RANGE')).toBe(true);
    expect(codesOf(doc)).toHaveLength(4);
  });

  it('refuses an opening that does not fit in its wall', () => {
    const doc = minimalDoc();
    doc.walls[0].openings[0].offset = 3.5; // 3.5 + 0.9 > 4 m
    expect(codesOf(doc)).toEqual(['OPENING_OUT_OF_WALL']);
    const tall = minimalDoc();
    tall.walls[0].openings[0].height = 2.7; // over the 2.6 m level
    expect(codesOf(tall)).toEqual(['OPENING_OUT_OF_WALL']);
  });

  it('refuses overlapping openings on one wall', () => {
    const doc = minimalDoc();
    doc.walls[0].openings.push({
      id: 'o2',
      kind: 'window',
      offset: 1.5,
      width: 1,
      height: 1,
      sill: 0.9,
    });
    expect(codesOf(doc)).toEqual(['OPENING_OVERLAP']);
  });

  it('refuses a self-intersecting room and one too small', () => {
    const doc = minimalDoc();
    doc.rooms[0].polygon = [
      [0, 0],
      [4, 4],
      [4, 0],
      [0, 4],
    ];
    expect(codesOf(doc)).toEqual(['INVALID_POLYGON']);
    const tiny = minimalDoc();
    tiny.rooms[0].polygon = [
      [0, 0],
      [0.5, 0],
      [0.5, 1],
      [0, 1],
    ];
    expect(codesOf(tiny)).toEqual(['INVALID_AREA']);
  });

  it('refuses more rooms than the limit', () => {
    const doc = minimalDoc();
    doc.rooms = Array.from({ length: 61 }, (_, i) => ({
      ...doc.rooms[0],
      id: `r${i}`,
    }));
    expect(codesOf(doc)).toContain('TOO_MANY');
  });

  it('refuses a document over 256 KB', () => {
    const doc = minimalDoc();
    doc.levels[0].name = 'x'.repeat(300 * 1024);
    expect(codesOf(doc)).toEqual(['TOO_LARGE']);
  });

  it('refuses names that are empty, too long or carry control characters', () => {
    const doc = minimalDoc();
    doc.rooms[0].name = 'x'.repeat(65);
    doc.levels[0].name = '';
    const ctrl = minimalDoc();
    ctrl.rooms[0].name = 'Living\u0000room';
    expect(codesOf(doc)).toEqual(['INVALID_NAME', 'INVALID_NAME']);
    expect(codesOf(ctrl)).toEqual(['INVALID_NAME']);
  });

  it('refuses a home without levels', () => {
    const doc = minimalDoc();
    doc.levels = [];
    expect(codesOf(doc)).toContain('NO_LEVELS');
  });

  it('refuses bad colors', () => {
    const doc = minimalDoc();
    doc.walls[0].color = 'red';
    expect(codesOf(doc)).toEqual(['INVALID_COLOR']);
  });

  it('warns, without refusing, about overlapping furniture', () => {
    const doc = minimalDoc();
    doc.items.push({ ...doc.items[0], id: 'i2' });
    const r = validateLayout(doc);
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toEqual(['ITEM_OVERLAP']);
  });

  it('caps the number of errors it reports', () => {
    const doc = minimalDoc();
    doc.items = Array.from({ length: 200 }, (_, i) => ({
      ...doc.items[0],
      id: `i${i}`,
      catalogId: 'nope',
    }));
    const codes = codesOf(doc);
    expect(codes.length).toBeLessThanOrEqual(50);
  });
});

describe('migrateLayout', () => {
  it('passes v1 through unchanged', () => {
    const doc = minimalDoc();
    expect(migrateLayout(doc)).toEqual({ ok: true, doc });
  });

  it('refuses versions it does not know (fail closed)', () => {
    expect(migrateLayout({ schemaVersion: 2 })).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED_VERSION' },
    });
    expect(migrateLayout(null)).toMatchObject({
      ok: false,
      error: { code: 'NOT_OBJECT' },
    });
  });
});
