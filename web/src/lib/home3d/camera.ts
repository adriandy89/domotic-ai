/**
 * The isometric camera of the 3D view. Floor points [x, z] of the layout are
 * three.js (x, 0, z); the camera looks down at ISO_ELEVATION from one of four
 * azimuths, 45° + k·90°. An azimuth θ puts the camera towards (sin θ, cos θ)
 * on the floor, the same convention as item rotations.
 */

export const AZIMUTHS = [45, 135, 225, 315] as const;
export const ISO_ELEVATION = 35;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;

export type Vec3 = [number, number, number];

const toRad = (deg: number) => (deg * Math.PI) / 180;
// 1e-9 is far below a millimetre; +0 turns -0 into 0.
const round = (v: number) => Math.round(v * 1e9) / 1e9 + 0;

/** Any integer to an index of AZIMUTHS. */
const wrap = (index: number): number => {
  const n = AZIMUTHS.length;
  return ((Math.trunc(index) % n) + n) % n;
};

/** The next azimuth index, wrapping round: 3 + 1 → 0, 0 − 1 → 3. */
export function rotateAzimuth(index: number, step: 1 | -1): number {
  return wrap(index + step);
}

/** Unit vector on the floor from the target towards the camera. */
export function cameraFloorDirection(index: number): [number, number] {
  const az = toRad(AZIMUTHS[wrap(index)]);
  return [round(Math.sin(az)), round(Math.cos(az))];
}

/** Camera minus target at any azimuth in degrees (for animated turns). */
export function cameraOffset(azimuthDeg: number, distance: number): Vec3 {
  const az = toRad(azimuthDeg);
  const el = toRad(ISO_ELEVATION);
  const flat = Math.cos(el) * distance;
  return [
    round(Math.sin(az) * flat),
    round(Math.sin(el) * distance),
    round(Math.cos(az) * flat),
  ];
}

/** Where the camera sits for an azimuth, looking at `target`. */
export function isoCameraPosition(
  index: number,
  target: Vec3,
  distance: number,
): Vec3 {
  const o = cameraOffset(AZIMUTHS[wrap(index)], distance);
  return [
    round(target[0] + o[0]),
    round(target[1] + o[1]),
    round(target[2] + o[2]),
  ];
}

/**
 * The angle to animate through from `from` to the azimuth `toIndex`, the
 * short way round (never more than 180°).
 */
export function turnTarget(fromDeg: number, toIndex: number): number {
  const to = AZIMUTHS[wrap(toIndex)];
  const delta = ((((to - fromDeg) % 360) + 540) % 360) - 180;
  return fromDeg + delta;
}

export const clampZoom = (zoom: number): number =>
  Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : 1;
