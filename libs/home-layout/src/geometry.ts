import type { Vec2 } from './types';

/** Tolerance for comparing coordinates, in meters. */
export const EPS = 1e-6;

const finite = (p: Vec2): boolean =>
  Array.isArray(p) &&
  p.length === 2 &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]);

const samePoint = (p: Vec2, q: Vec2): boolean =>
  Math.abs(p[0] - q[0]) < EPS && Math.abs(p[1] - q[1]) < EPS;

/** Shoelace sum: positive or negative depending on the winding. */
function signedArea(poly: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    sum += x1 * z2 - x2 * z1;
  }
  return sum / 2;
}

/** Area of a polygon in m², whatever its winding; 0 below 3 points. */
export function polygonArea(poly: Vec2[]): number {
  if (poly.length < 3) return 0;
  return Math.abs(signedArea(poly));
}

export function segmentLength(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Orientation of r relative to p→q: 1 left, -1 right, 0 collinear. */
function orient(p: Vec2, q: Vec2, r: Vec2): number {
  const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (Math.abs(v) < EPS) return 0;
  return v > 0 ? 1 : -1;
}

/** r lies on the segment p–q (given that the three are collinear). */
function within(p: Vec2, q: Vec2, r: Vec2): boolean {
  return (
    Math.min(p[0], q[0]) - EPS <= r[0] &&
    r[0] <= Math.max(p[0], q[0]) + EPS &&
    Math.min(p[1], q[1]) - EPS <= r[1] &&
    r[1] <= Math.max(p[1], q[1]) + EPS
  );
}

/** Segments p1–q1 and p2–q2 touch or cross (endpoints included). */
export function segmentsIntersect(
  p1: Vec2,
  q1: Vec2,
  p2: Vec2,
  q2: Vec2,
): boolean {
  const o1 = orient(p1, q1, p2);
  const o2 = orient(p1, q1, q2);
  const o3 = orient(p2, q2, p1);
  const o4 = orient(p2, q2, q1);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && within(p1, q1, p2)) return true;
  if (o2 === 0 && within(p1, q1, q2)) return true;
  if (o3 === 0 && within(p2, q2, p1)) return true;
  if (o4 === 0 && within(p2, q2, q1)) return true;
  return false;
}

/**
 * A polygon a room can have: at least 3 finite points, no repeated vertex,
 * some area, and no edge crossing a non-adjacent edge. Anything else is
 * refused (fail closed).
 */
export function isSimplePolygon(poly: Vec2[]): boolean {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  if (!poly.every(finite)) return false;
  for (let i = 0; i < poly.length; i++) {
    for (let j = i + 1; j < poly.length; j++) {
      if (samePoint(poly[i], poly[j])) return false;
    }
  }
  if (polygonArea(poly) < EPS) return false;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a1 = poly[i];
    const b1 = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      // Adjacent edges share a vertex by construction.
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const a2 = poly[j];
      const b2 = poly[(j + 1) % n];
      if (segmentsIntersect(a1, b1, a2, b2)) return false;
    }
  }
  return true;
}

/** Point p lies on the segment a–b. */
function onSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  return orient(a, b, p) === 0 && within(a, b, p);
}

/** Inside or on the border of the polygon (ray casting). */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    if (onSegment(p, poly[i], poly[(i + 1) % n])) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > p[1] !== zj > p[1]) {
      const x = ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi;
      if (p[0] < x) inside = !inside;
    }
  }
  return inside;
}

/** Strictly inside the polygon: inside and not on its border. */
function strictlyInside(p: Vec2, poly: Vec2[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    if (onSegment(p, poly[i], poly[(i + 1) % n])) return false;
  }
  return pointInPolygon(p, poly);
}

/** The segments cross at one point inside both (touching does not count). */
function segmentsCross(p1: Vec2, q1: Vec2, p2: Vec2, q2: Vec2): boolean {
  return (
    orient(p1, q1, p2) * orient(p1, q1, q2) === -1 &&
    orient(p2, q2, p1) * orient(p2, q2, q1) === -1
  );
}

/** Points along a polygon's border, its vertices first. */
function borderSamples(poly: Vec2[]): Vec2[] {
  const out: Vec2[] = [...poly];
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    for (const t of [0.25, 0.5, 0.75]) {
      out.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  return out;
}

/**
 * Two simple polygons share some area. Rooms that only touch along a wall
 * or at a corner do not overlap.
 */
export function polygonsOverlap(a: Vec2[], b: Vec2[]): boolean {
  const ba = polygonBounds(a);
  const bb = polygonBounds(b);
  if (
    ba.maxX <= bb.minX + EPS ||
    bb.maxX <= ba.minX + EPS ||
    ba.maxZ <= bb.minZ + EPS ||
    bb.maxZ <= ba.minZ + EPS
  ) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (
        segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])
      ) {
        return true;
      }
    }
  }
  if (borderSamples(a).some((p) => strictlyInside(p, b))) return true;
  if (borderSamples(b).some((p) => strictlyInside(p, a))) return true;
  // Same outline: every border point lies on the other's border.
  const inner = centroid(a);
  return strictlyInside(inner, a) && strictlyInside(inner, b);
}

export interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export function polygonBounds(poly: Vec2[]): Bounds {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

/** Area centroid (falls back to the vertex mean for degenerate polygons). */
export function centroid(poly: Vec2[]): Vec2 {
  const a = signedArea(poly);
  if (Math.abs(a) < EPS) {
    const n = poly.length || 1;
    const sx = poly.reduce((s, p) => s + p[0], 0);
    const sz = poly.reduce((s, p) => s + p[1], 0);
    return [sx / n, sz / n];
  }
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const f = x1 * z2 - x2 * z1;
    cx += (x1 + x2) * f;
    cz += (z1 + z2) * f;
  }
  return [cx / (6 * a), cz / (6 * a)];
}
