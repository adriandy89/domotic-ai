/**
 * The furniture solver: the design assistant asks for "a sofa against the
 * north wall" and gets metres, or an error that says how much room there is.
 */
import { emptyLayout, itemCollisions, itemFootprint } from './edit';
import { pointInPolygon } from './geometry';
import { applyOps, type LayoutOp } from './ops';
import {
  freeWallLengths,
  parseAnchor,
  placeAgainst,
  roomEdges,
  type Anchor,
} from './solver';
import type { HomeLayoutDoc, Item, Vec2 } from './types';

/** One room with its walls (0.25 m thick), plus whatever ops follow. */
function roomDoc(w: number, d: number, more: LayoutOp[] = []): HomeLayoutDoc {
  const polygon: Vec2[] = [
    [0, 0],
    [w, 0],
    [w, d],
    [0, d],
  ];
  const { doc, results } = applyOps(emptyLayout('Ground'), [
    {
      op: 'room.add',
      room: {
        id: 'r1',
        levelId: 'l0',
        name: 'Salón',
        kind: 'living',
        polygon,
        floor: 'wood',
      },
      withWalls: true,
    },
    ...more,
  ]);
  const failed = results.find((r) => !r.ok);
  if (failed) throw new Error(JSON.stringify(failed));
  return doc;
}

/** The wall along a side of the room (n: z = 0, e: x = w…). */
function wallOn(doc: HomeLayoutDoc, side: 'n' | 'e' | 's' | 'w'): string {
  const room = doc.rooms[0];
  const edge = roomEdges(doc, room).find((e) => e.side === side);
  if (!edge?.walls[0]) throw new Error(`no ${side} wall`);
  return edge.walls[0].id;
}

function place(doc: HomeLayoutDoc, catalogId: string, anchor: Anchor): Item {
  const res = placeAgainst(doc, 'r1', catalogId, anchor);
  if (!res.ok) throw new Error(res.message);
  return res.item;
}

const add = (doc: HomeLayoutDoc, item: Item): HomeLayoutDoc => {
  const { doc: next, results } = applyOps(doc, [{ op: 'item.add', item }]);
  expect(results[0].ok).toBe(true);
  return next;
};

/** Inside the room and touching nothing. */
function expectClear(doc: HomeLayoutDoc, item: Item) {
  expect(itemCollisions(doc, item)).toEqual([]);
  for (const c of itemFootprint(item) ?? []) {
    expect(pointInPolygon(c, doc.rooms[0].polygon)).toBe(true);
  }
}

describe('parseAnchor', () => {
  it.each([
    ['wall:n', { kind: 'wall', side: 'n' }],
    ['center', { kind: 'center' }],
    ['corner:se', { kind: 'corner', corner: 'se' }],
    ['facing:i3', { kind: 'facing', itemId: 'i3' }],
  ])('reads %s', (text, anchor) => {
    expect(parseAnchor(text)).toEqual(anchor);
  });

  it.each(['wall', 'wall:x', 'corner:n', 'facing:', 'facing:Bad Id', 'up', ''])(
    'refuses %j',
    (text) => {
      expect(parseAnchor(text)).toBeNull();
    },
  );
});

describe('placeAgainst — against a wall', () => {
  it('puts the back to the wall face, centred, facing into the room', () => {
    const doc = roomDoc(5, 4);
    const north = place(doc, 'sofa-3', { kind: 'wall', side: 'n' });
    // Back on the inner face (0.125) + half the depth (0.45).
    expect(north.position).toEqual([2.5, 0, 0.575]);
    expect(north.rotation).toBe(0);
    expectClear(doc, north);

    const south = place(doc, 'sofa-3', { kind: 'wall', side: 's' });
    expect(south.position).toEqual([2.5, 0, 3.425]);
    expect(south.rotation).toBe(180);

    const west = place(doc, 'sofa-3', { kind: 'wall', side: 'w' });
    expect(west.position).toEqual([0.575, 0, 2]);
    expect(west.rotation).toBe(90);

    const east = place(doc, 'sofa-3', { kind: 'wall', side: 'e' });
    expect(east.position).toEqual([4.425, 0, 2]);
    expect(east.rotation).toBe(270);
  });

  it('says how much wall is free when the piece does not fit', () => {
    const doc = roomDoc(2, 3);
    const res = placeAgainst(doc, 'r1', 'sofa-3', { kind: 'wall', side: 'n' });
    expect(res).toEqual({
      ok: false,
      code: 'NO_SPACE',
      free: 1.75,
      message: '1.75 m free on the north wall of "Salón", sofa-3 needs 2.1 m',
    });
  });

  it('keeps a door and the floor it swings over clear', () => {
    let doc = roomDoc(5, 4);
    doc = applyOps(doc, [
      {
        op: 'opening.add',
        wallId: wallOn(doc, 'n'),
        opening: {
          id: 'o1',
          kind: 'door',
          offset: 1.5,
          width: 0.9,
          height: 2.1,
          sill: 0,
        },
      },
    ]).doc;
    const sofa = place(doc, 'sofa-3', { kind: 'wall', side: 'n' });
    // The longer free stretch is east of the door (2.4 → 4.875 m).
    expect(sofa.position[0] - 2.1 / 2).toBeGreaterThanOrEqual(2.4 - 1e-6);
    expectClear(doc, sofa);
    // A piece in the middle of the room stays out of the swing too.
    const table = place(doc, 'dining-set-4', { kind: 'center' });
    expectClear(doc, table);
  });

  it('lets low pieces go under a window, not tall ones', () => {
    let doc = roomDoc(5, 4);
    doc = applyOps(doc, [
      {
        op: 'opening.add',
        wallId: wallOn(doc, 'e'),
        opening: {
          id: 'o1',
          kind: 'window',
          offset: 0.4,
          width: 3.2,
          height: 1.2,
          sill: 0.9,
        },
      },
    ]).doc;
    // The sofa (0.85 m) fits under the 0.9 m sill; the TV unit (1.35 m)
    // only has the stretches beside the window.
    expect(
      placeAgainst(doc, 'r1', 'sofa-3', { kind: 'wall', side: 'e' }).ok,
    ).toBe(true);
    const tv = placeAgainst(doc, 'r1', 'tv-unit', { kind: 'wall', side: 'e' });
    expect(tv.ok).toBe(false);
    if (!tv.ok) expect(tv.code).toBe('NO_SPACE');
  });

  it('works around furniture already there, or says the wall is full', () => {
    let doc = roomDoc(5, 4);
    doc = add(doc, place(doc, 'sofa-3', { kind: 'wall', side: 'n' }));
    const armchair = place(doc, 'armchair', { kind: 'wall', side: 'n' });
    expectClear(doc, armchair);
    const second = placeAgainst(doc, 'r1', 'sofa-3', {
      kind: 'wall',
      side: 'n',
    });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.code).toBe('NO_SPACE');
      expect(second.free).toBeGreaterThan(1.2);
      expect(second.free).toBeLessThan(1.4);
    }
  });

  it('gives each new piece a fresh id', () => {
    let doc = roomDoc(5, 4);
    const first = place(doc, 'plant', { kind: 'corner', corner: 'ne' });
    doc = add(doc, first);
    const next = place(doc, 'plant', { kind: 'corner', corner: 'sw' });
    expect(next.id).not.toBe(first.id);
  });
});

describe('placeAgainst — corner, centre and facing', () => {
  it('tucks a piece into the corner asked for', () => {
    const doc = roomDoc(5, 4);
    const ne = place(doc, 'armchair', { kind: 'corner', corner: 'ne' });
    expect(ne.position[0]).toBeGreaterThan(4);
    expect(ne.position[2]).toBeLessThan(1);
    expectClear(doc, ne);
    const sw = place(doc, 'armchair', { kind: 'corner', corner: 'sw' });
    expect(sw.position[0]).toBeLessThan(1);
    expect(sw.position[2]).toBeGreaterThan(3);
  });

  it('puts a piece in the middle, or as near as it can', () => {
    let doc = roomDoc(5, 4);
    const rug = place(doc, 'coffee-table', { kind: 'center' });
    expect(rug.position).toEqual([2.5, 0, 2]);
    doc = add(doc, rug);
    const next = place(doc, 'coffee-table', { kind: 'center' });
    expectClear(doc, next);
    expect(next.position).not.toEqual(rug.position);
  });

  it('faces another piece from across the room (a sofa facing the TV)', () => {
    let doc = roomDoc(5, 5);
    const tv = place(doc, 'tv-unit', { kind: 'wall', side: 'n' });
    doc = add(doc, tv);
    const sofa = place(doc, 'sofa-3', { kind: 'facing', itemId: tv.id });
    expect(sofa.rotation).toBe(180);
    expect(sofa.position[0]).toBeCloseTo(tv.position[0]);
    expect(sofa.position[2]).toBeGreaterThan(tv.position[2] + 1.5);
    expectClear(doc, sofa);
  });

  it('fails closed on what does not exist', () => {
    const doc = roomDoc(5, 4);
    expect(
      placeAgainst(doc, 'nope', 'sofa-3', { kind: 'center' }),
    ).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(placeAgainst(doc, 'r1', 'throne', { kind: 'center' })).toMatchObject(
      {
        ok: false,
        code: 'NOT_FOUND',
      },
    );
    expect(
      placeAgainst(doc, 'r1', 'sofa-3', { kind: 'facing', itemId: 'i9' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('answers the same for the same document', () => {
    const doc = roomDoc(5, 4);
    const anchors: Anchor[] = [
      { kind: 'wall', side: 'w' },
      { kind: 'corner', corner: 'se' },
      { kind: 'center' },
    ];
    for (const anchor of anchors) {
      expect(placeAgainst(doc, 'r1', 'desk', anchor)).toEqual(
        placeAgainst(doc, 'r1', 'desk', anchor),
      );
    }
  });

  it('never changes the document it is given', () => {
    const doc = roomDoc(5, 4);
    const before = JSON.stringify(doc);
    place(doc, 'sofa-3', { kind: 'wall', side: 'n' });
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('freeWallLengths', () => {
  it('measures each side between the walls that meet it', () => {
    const doc = roomDoc(5, 4);
    expect(freeWallLengths(doc, doc.rooms[0])).toEqual({
      n: 4.75,
      e: 3.75,
      s: 4.75,
      w: 3.75,
    });
  });
});
