import { describe, expect, it } from 'vitest';
import {
  applyOps,
  emptyLayout,
  type HomeLayoutDoc,
  type LayoutOp,
} from '../../vendor/home-layout';
import {
  acceptedOps,
  previewSteps,
  type AssistantStep,
} from './assistant-review';
import { diffDocs } from './ghost-diff';

const square = (x: number, z: number, s = 4): [number, number][] => [
  [x, z],
  [x + s, z],
  [x + s, z + s],
  [x, z + s],
];

const addRoom = (id: string, x: number, name = id): LayoutOp => ({
  op: 'room.add',
  room: {
    id,
    levelId: 'l0',
    name,
    kind: 'living',
    polygon: square(x, 0),
    floor: 'wood',
  },
  withWalls: true,
});

const addPlant = (id: string, x: number): LayoutOp => ({
  op: 'item.add',
  item: {
    id,
    catalogId: 'plant',
    levelId: 'l0',
    position: [x, 0, 2],
    rotation: 0,
  },
});

const base = (): HomeLayoutDoc => emptyLayout('Baja');

/** Steps as the assistant streams them: the second furnishes the first's room. */
const STEPS: AssistantStep[] = [
  { id: 's1', label: 'Salón', ops: [addRoom('r9', 0)] },
  { id: 's2', label: 'Planta', ops: [addPlant('i9', 2)] },
  { id: 's3', label: 'Estudio', ops: [addRoom('r10', 10)] },
];

describe('previewSteps', () => {
  it('applies every checked step in order', () => {
    const p = previewSteps(base(), STEPS, new Set(['s1', 's2', 's3']));
    expect(p.applied).toEqual(['s1', 's2', 's3']);
    expect(p.blocked).toEqual([]);
    expect(p.doc.rooms.map((r) => r.id)).toEqual(['r9', 'r10']);
    expect(p.doc.items.map((i) => i.id)).toEqual(['i9']);
  });

  it('leaves out an unchecked step', () => {
    const p = previewSteps(base(), STEPS, new Set(['s1', 's2']));
    expect(p.applied).toEqual(['s1', 's2']);
    expect(p.doc.rooms.map((r) => r.id)).toEqual(['r9']);
  });

  it('blocks a step that needs an unchecked one, and names it', () => {
    // The second step renames the room the first one creates.
    const steps: AssistantStep[] = [
      { id: 's1', label: 'Salón', ops: [addRoom('r9', 0)] },
      {
        id: 's2',
        label: 'Sala',
        ops: [{ op: 'room.update', id: 'r9', patch: { name: 'Sala' } }],
      },
    ];
    const start = base();
    const p = previewSteps(start, steps, new Set(['s2']));
    expect(p.applied).toEqual([]);
    expect(p.blocked).toEqual([
      { stepId: 's2', needs: ['s1'], message: expect.any(String) as string },
    ]);
    expect(p.doc).toBe(start);
  });

  it('never lets a step act on a reused id when its creator is left out', () => {
    // i2 is removed, the new armchair reuses its id, then it is turned.
    const start = applyOps(base(), [
      addRoom('r1', 0),
      addPlant('i1', 1),
      addPlant('i2', 2),
      addPlant('i3', 3),
    ]).doc;
    const steps: AssistantStep[] = [
      { id: 's1', label: 'Quitar', ops: [{ op: 'item.remove', id: 'i2' }] },
      { id: 's2', label: 'Sillón', ops: [addPlant('i2', 1.5)] },
      {
        id: 's3',
        label: 'Girar',
        ops: [{ op: 'item.update', id: 'i2', patch: { rotation: 90 } }],
      },
    ];
    const p = previewSteps(start, steps, new Set(['s2', 's3']));
    expect(p.applied).toEqual([]);
    expect(p.blocked.map((b) => [b.stepId, b.needs])).toEqual([
      ['s2', []],
      ['s3', ['s2']],
    ]);
    expect(p.doc.items.find((i) => i.id === 'i2')?.rotation).toBe(0);
    expect(acceptedOps(start, steps, new Set(['s2', 's3']))).toEqual([]);
  });

  it('blocks furniture and devices left in the void of a left-out room', () => {
    const steps: AssistantStep[] = [
      { id: 's1', label: 'Dormitorio', ops: [addRoom('r1', 0)] },
      {
        id: 's2',
        label: 'Muebles',
        ops: [
          addPlant('i1', 2),
          {
            op: 'device.place',
            placement: {
              deviceId: '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f',
              levelId: 'l0',
              position: [1, 2.4, 1],
              mount: 'ceiling',
              rotation: 0,
            },
          },
        ],
      },
      { id: 's3', label: 'Estudio', ops: [addRoom('r2', 10)] },
    ];
    const p = previewSteps(base(), steps, new Set(['s2', 's3']));
    expect(p.applied).toEqual(['s3']);
    expect(p.blocked).toEqual([
      { stepId: 's2', needs: ['s1'], message: expect.any(String) as string },
    ]);
    expect(p.doc.items).toEqual([]);
    expect(p.doc.devices).toEqual([]);
  });

  it('names the room step a door on its new wall needs', () => {
    const withRoom = applyOps(base(), [addRoom('r1', 0)]);
    const wallId = withRoom.results[0].ok
      ? withRoom.results[0].created![0]
      : '';
    const steps: AssistantStep[] = [
      { id: 's1', label: 'Salón', ops: [addRoom('r1', 0)] },
      {
        id: 's2',
        label: 'Puerta',
        ops: [
          {
            op: 'opening.add',
            wallId,
            opening: {
              id: 'o1',
              kind: 'door',
              offset: 1,
              width: 0.8,
              height: 2.1,
              sill: 0,
            },
          },
        ],
      },
    ];
    const p = previewSteps(base(), steps, new Set(['s2']));
    expect(p.blocked.map((b) => [b.stepId, b.needs])).toEqual([['s2', ['s1']]]);
  });

  it('does not need a left-out step that only changed something', () => {
    const start = applyOps(base(), [addRoom('r1', 0), addPlant('i3', 2)]).doc;
    const steps: AssistantStep[] = [
      {
        id: 's1',
        label: 'Girar',
        ops: [{ op: 'item.update', id: 'i3', patch: { rotation: 90 } }],
      },
      {
        id: 's2',
        label: 'Mover',
        ops: [{ op: 'item.update', id: 'i3', patch: { position: [3, 0, 2] } }],
      },
    ];
    const p = previewSteps(start, steps, new Set(['s2']));
    expect(p.applied).toEqual(['s2']);
    expect(p.blocked).toEqual([]);
  });

  it('gives the ops to accept: the applied steps, in order', () => {
    const included = new Set(['s1', 's3']);
    const ops = acceptedOps(base(), STEPS, included);
    expect(ops).toEqual([...STEPS[0].ops, ...STEPS[2].ops]);
    const res = applyOps(base(), ops);
    expect(res.results.every((r) => r.ok)).toBe(true);
  });
});

describe('diffDocs', () => {
  it('names what was added, removed and moved, by scene key', () => {
    const before = applyOps(base(), [addRoom('r1', 0), addPlant('i1', 1)]).doc;
    const after = applyOps(before, [
      addRoom('r2', 10),
      { op: 'item.update', id: 'i1', patch: { position: [2, 0, 2] } },
    ]).doc;
    const d = diffDocs(before, after);
    expect(d.addedRooms).toEqual(new Set(['r2']));
    expect([...d.added].some((k) => k.startsWith('wall:'))).toBe(true);
    expect(d.moved).toEqual(new Set(['item:i1']));
    expect(d.removed.size).toBe(0);

    const back = diffDocs(after, before);
    expect(back.removedRooms).toEqual(new Set(['r2']));
    expect([...back.removed].every((k) => k.startsWith('wall:'))).toBe(true);
  });

  it('is empty for the same document', () => {
    const doc = applyOps(base(), [addRoom('r1', 0)]).doc;
    const d = diffDocs(doc, doc);
    expect(d.added.size + d.removed.size + d.moved.size).toBe(0);
  });
});
