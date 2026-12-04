import { describe, expect, it } from 'vitest';
import {
  IDENTITY_VIEW,
  centerOn,
  clampView,
  clientToPercent,
  nudgePosition,
  percentToViewport,
  zoomAt,
} from './map-geometry';

const rect = { left: 100, top: 50, width: 500, height: 300 };
const size = { width: 500, height: 300 };

describe('clientToPercent', () => {
  it('maps a click to % of the plan without zoom', () => {
    expect(clientToPercent({ x: 350, y: 200 }, rect, IDENTITY_VIEW)).toEqual({
      x: 50,
      y: 50,
    });
  });

  it('accounts for zoom and pan', () => {
    // At 2× zoomed on the top-left quarter, the viewport centre is at 25%/25%.
    const view = { scale: 2, tx: 0, ty: 0 };
    expect(clientToPercent({ x: 350, y: 200 }, rect, view)).toEqual({
      x: 25,
      y: 25,
    });
    // Panned to the bottom-right quarter: the centre is at 75%/75%.
    const panned = { scale: 2, tx: -500, ty: -300 };
    expect(clientToPercent({ x: 350, y: 200 }, rect, panned)).toEqual({
      x: 75,
      y: 75,
    });
  });

  it('clamps to the plan', () => {
    expect(clientToPercent({ x: 0, y: 1000 }, rect, IDENTITY_VIEW)).toEqual({
      x: 0,
      y: 100,
    });
  });

  it('round-trips with percentToViewport', () => {
    const view = { scale: 1.5, tx: -120, ty: -40 };
    const p = percentToViewport({ x: 40, y: 60 }, size, view);
    expect(
      clientToPercent({ x: p.x + rect.left, y: p.y + rect.top }, rect, view),
    ).toEqual({ x: 40, y: 60 });
  });

  it('returns null for a zero-sized plan (not laid out yet)', () => {
    expect(
      clientToPercent({ x: 1, y: 1 }, { ...rect, width: 0 }, IDENTITY_VIEW),
    ).toBeNull();
  });
});

describe('zoomAt', () => {
  it('keeps the anchor point still', () => {
    const anchor = { x: 200, y: 120 };
    const before = { x: 40, y: 40 };
    const view = zoomAt(IDENTITY_VIEW, 2, anchor, size);
    expect(view.scale).toBe(2);
    const after = clientToPercent(
      { x: anchor.x + rect.left, y: anchor.y + rect.top },
      rect,
      view,
    );
    expect(after).toEqual(before);
  });

  it('respects the zoom limits', () => {
    expect(zoomAt(IDENTITY_VIEW, 0.5, { x: 0, y: 0 }, size)).toEqual(
      IDENTITY_VIEW,
    );
    expect(
      zoomAt({ scale: 3.5, tx: 0, ty: 0 }, 2, { x: 0, y: 0 }, size).scale,
    ).toBe(4);
  });
});

describe('clampView', () => {
  it('never shows space outside the plan', () => {
    expect(clampView({ scale: 2, tx: 50, ty: -900 }, size)).toEqual({
      scale: 2,
      tx: 0,
      ty: -300,
    });
  });

  it('resets the pan at 1×', () => {
    expect(clampView({ scale: 1, tx: -40, ty: 10 }, size)).toEqual(
      IDENTITY_VIEW,
    );
  });
});

describe('nudgePosition', () => {
  it('moves with the arrow keys, bigger steps with shift', () => {
    expect(nudgePosition({ x: 50, y: 50 }, 'ArrowLeft', false)).toEqual({
      x: 49,
      y: 50,
    });
    expect(nudgePosition({ x: 50, y: 50 }, 'ArrowDown', true)).toEqual({
      x: 50,
      y: 55,
    });
  });

  it('stays on the plan and ignores other keys', () => {
    expect(nudgePosition({ x: 0.5, y: 99 }, 'ArrowLeft', false)).toEqual({
      x: 0,
      y: 99,
    });
    expect(nudgePosition({ x: 50, y: 50 }, 'Enter', false)).toBeNull();
  });
});

describe('centerOn', () => {
  it('pans a zoomed plan so the position sits in the middle', () => {
    const view = centerOn({ scale: 2, tx: 0, ty: 0 }, { x: 50, y: 50 }, size);
    expect(view).toEqual({ scale: 2, tx: -250, ty: -150 });
    expect(percentToViewport({ x: 50, y: 50 }, size, view)).toEqual({
      x: 250,
      y: 150,
    });
  });

  it('stays inside the plan near its edges', () => {
    expect(
      centerOn({ scale: 2, tx: 0, ty: 0 }, { x: 0, y: 100 }, size),
    ).toEqual({ scale: 2, tx: 0, ty: -300 });
  });

  it('leaves an unzoomed plan alone', () => {
    expect(centerOn(IDENTITY_VIEW, { x: 10, y: 90 }, size)).toEqual(
      IDENTITY_VIEW,
    );
  });
});
