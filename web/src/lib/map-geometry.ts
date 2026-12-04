/**
 * Floor-plan geometry. Device positions are stored as % of the 5:3 plan
 * container (0–100 on each axis); zoom and pan only change how the plan is
 * shown, never the stored coordinates.
 *
 * The plan is drawn as `translate(tx, ty) scale(scale)` with origin 0 0
 * inside a viewport of the same size as the unzoomed plan.
 */

export interface PlanView {
  scale: number;
  /** Pan in viewport pixels (≤ 0 once zoomed in). */
  tx: number;
  ty: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  left: number;
  top: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export const IDENTITY_VIEW: PlanView = { scale: 1, tx: 0, ty: 0 };

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
// Two decimals of a percent is far below a pixel; +0 turns -0 into 0.
const round = (v: number) => Math.round(v * 100) / 100 + 0;

/**
 * A pointer position (client px) as % of the plan, through the current
 * zoom/pan, clamped to the plan. Null while the plan has no size.
 */
export function clientToPercent(
  point: Point,
  rect: Rect,
  view: PlanView,
): Point | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = (point.x - rect.left - view.tx) / view.scale;
  const y = (point.y - rect.top - view.ty) / view.scale;
  return {
    x: round(clamp((x / rect.width) * 100, 0, 100)),
    y: round(clamp((y / rect.height) * 100, 0, 100)),
  };
}

/** Where a stored % position appears in the viewport (px). */
export function percentToViewport(
  pos: Point,
  size: Size,
  view: PlanView,
): Point {
  return {
    x: (pos.x / 100) * size.width * view.scale + view.tx,
    y: (pos.y / 100) * size.height * view.scale + view.ty,
  };
}

/** Keep the zoom in range and the plan covering the whole viewport. */
export function clampView(view: PlanView, size: Size): PlanView {
  const scale = clamp(view.scale, MIN_ZOOM, MAX_ZOOM);
  const minTx = size.width - size.width * scale;
  const minTy = size.height - size.height * scale;
  return {
    scale,
    tx: round(clamp(view.tx, minTx, 0)),
    ty: round(clamp(view.ty, minTy, 0)),
  };
}

/** Zoom by `factor` keeping `anchor` (viewport px) under the pointer. */
export function zoomAt(
  view: PlanView,
  factor: number,
  anchor: Point,
  size: Size,
): PlanView {
  const scale = clamp(view.scale * factor, MIN_ZOOM, MAX_ZOOM);
  const k = scale / view.scale;
  return clampView(
    {
      scale,
      tx: anchor.x - (anchor.x - view.tx) * k,
      ty: anchor.y - (anchor.y - view.ty) * k,
    },
    size,
  );
}

/** Whether a stored % position shows in the viewport, `margin` px inside. */
export function isInView(
  pos: Point,
  size: Size,
  view: PlanView,
  margin = 0,
): boolean {
  const p = percentToViewport(pos, size, view);
  return (
    p.x >= margin &&
    p.y >= margin &&
    p.x <= size.width - margin &&
    p.y <= size.height - margin
  );
}

/**
 * Where a dragged marker goes: the pointer (%) less where it was grabbed,
 * relative to the marker's point, so it doesn't jump to the pointer.
 */
export function withGrabOffset(pointer: Point, offset: Point): Point {
  return {
    x: round(clamp(pointer.x - offset.x, 0, 100)),
    y: round(clamp(pointer.y - offset.y, 0, 100)),
  };
}

/** Pan (same zoom) so a stored % position sits mid-viewport, in bounds. */
export function centerOn(view: PlanView, pos: Point, size: Size): PlanView {
  return clampView(
    {
      scale: view.scale,
      tx: size.width / 2 - (pos.x / 100) * size.width * view.scale,
      ty: size.height / 2 - (pos.y / 100) * size.height * view.scale,
    },
    size,
  );
}

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Arrow keys move a marker 1% (5% with Shift); null for other keys. */
export function nudgePosition(
  pos: Point,
  key: string,
  big: boolean,
): Point | null {
  const dir = ARROWS[key];
  if (!dir) return null;
  const step = big ? 5 : 1;
  return {
    x: round(clamp(pos.x + dir.x * step, 0, 100)),
    y: round(clamp(pos.y + dir.y * step, 0, 100)),
  };
}
