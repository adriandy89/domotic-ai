import { describe, expect, it } from 'vitest';
import { buildTemplate, emptyLayout } from '../../vendor/home-layout';
import type { HomeLayoutDoc, Level } from '../../vendor/home-layout';
import { toolGhost } from './tool-ghost';

const level: Level = { id: 'l0', name: 'G', elevation: 0, height: 2.6 };
const walled: HomeLayoutDoc = {
  ...emptyLayout('G'),
  walls: [
    {
      id: 'w1',
      levelId: 'l0',
      a: [0, 0],
      b: [4, 0],
      thickness: 0.12,
      openings: [],
    },
  ],
};

describe('toolGhost', () => {
  it('draws the room being dragged as a slab, red while too small', () => {
    const big = toolGhost(walled, level, {
      kind: 'rect',
      a: [0, 0],
      b: [3, 2],
    });
    expect(big?.ok).toBe(true);
    expect(big?.boxes).toHaveLength(1);
    expect(big?.boxes[0].size[0]).toBe(3);
    expect(big?.boxes[0].size[2]).toBe(2);
    expect(big?.boxes[0].position[0]).toBe(1.5);
    const small = toolGhost(walled, level, {
      kind: 'rect',
      a: [0, 0],
      b: [0.5, 0.5],
    });
    expect(small?.ok).toBe(false);
  });

  it('draws the next wall from the last point to the pointer', () => {
    const g = toolGhost(walled, level, {
      kind: 'wall',
      chain: { points: [[0, 1]] },
      hover: [3, 1],
    });
    expect(g?.ok).toBe(true);
    // The start marker, the pointer marker and the wall itself.
    expect(g?.boxes.some((b) => b.size[0] === 3 && b.size[1] === 2.6)).toBe(
      true,
    );
  });

  it('shows a fitted opening, or the whole wall in red when it does not fit', () => {
    const fits = toolGhost(walled, level, {
      kind: 'opening',
      openingKind: 'window',
      hover: [2, 0.1],
    });
    expect(fits?.ok).toBe(true);
    expect(fits?.boxes.length).toBeGreaterThan(0);
    const short: HomeLayoutDoc = {
      ...walled,
      walls: [{ ...walled.walls[0], b: [0.5, 0] }],
    };
    const red = toolGhost(short, level, {
      kind: 'opening',
      openingKind: 'door',
      hover: [0.25, 0],
    });
    expect(red?.ok).toBe(false);
    expect(red?.boxes.every((b) => b.size[2] === 0.12)).toBe(true);
    expect(
      toolGhost(walled, level, {
        kind: 'opening',
        openingKind: 'door',
        hover: [2, 3],
      }),
    ).toBeNull();
  });

  it('shows a piece in hand, red where it collides', () => {
    const doc = buildTemplate('studio');
    const l0 = doc.levels[0];
    const sofa = doc.items.find((i) => i.catalogId === 'sofa-3');
    if (!sofa) throw new Error('The studio has a sofa');
    const onTop = toolGhost(doc, l0, {
      kind: 'item',
      catalogId: 'sofa-3',
      rotation: sofa.rotation,
      hover: [sofa.position[0], sofa.position[2]],
    });
    expect(onTop?.ok).toBe(false);
    expect(onTop?.boxes.length).toBeGreaterThan(0);
    expect(
      toolGhost(doc, l0, {
        kind: 'item',
        catalogId: 'nope',
        rotation: 0,
        hover: [0, 0],
      }),
    ).toBeNull();
  });

  it('shows a device in hand where it would hang', () => {
    const g = toolGhost(walled, level, {
      kind: 'device',
      deviceId: '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f',
      deviceKind: 'light',
      rotation: 0,
      hover: [2, 2],
    });
    expect(g?.ok).toBe(true);
    expect(g?.boxes[0].position).toEqual([2, 2.55, 2]);
  });
});
