import { isCatalogId, CATALOG } from './catalog';
import { EPS, isSimplePolygon, polygonArea, segmentLength } from './geometry';
import {
  FLOOR_MATERIALS,
  HEX_COLOR_PATTERN,
  HINGES,
  ID_PATTERN,
  LIMITS,
  MOUNTS,
  OPENING_KINDS,
  ROOM_KINDS,
  SCHEMA_VERSION,
  UUID_PATTERN,
} from './types';
import type { HomeLayoutDoc, LayoutError, Vec2 } from './types';

/** Reports stop growing past these: a hostile document can't flood a reply. */
const MAX_ERRORS = 50;
const MAX_WARNINGS = 50;
const MIN_WALL_LENGTH = 0.1;
/** Items this low (rugs) lie under others: never an overlap. */
const FLAT_ITEM_HEIGHT = 0.05;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export type ValidationResult =
  | { ok: true; doc: HomeLayoutDoc; warnings: LayoutError[] }
  | { ok: false; errors: LayoutError[]; warnings: LayoutError[] };

type Obj = Record<string, unknown>;

interface Ctx {
  errors: LayoutError[];
  warnings: LayoutError[];
}

const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function error(ctx: Ctx, code: string, path: string, message: string): void {
  if (ctx.errors.length < MAX_ERRORS) ctx.errors.push({ code, path, message });
}

function warn(ctx: Ctx, code: string, path: string, message: string): void {
  if (ctx.warnings.length < MAX_WARNINGS) {
    ctx.warnings.push({ code, path, message });
  }
}

/** Unknown keys and missing required ones; true when all required exist. */
function keys(
  ctx: Ctx,
  o: Obj,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  for (const k of Object.keys(o)) {
    if (!required.includes(k) && !optional.includes(k)) {
      error(ctx, 'UNKNOWN_KEY', `${path}.${k}`, `Unknown field "${k}"`);
    }
  }
  let complete = true;
  for (const k of required) {
    if (!(k in o)) {
      error(ctx, 'MISSING_FIELD', `${path}.${k}`, `Missing field "${k}"`);
      complete = false;
    }
  }
  return complete;
}

function id(ctx: Ctx, v: unknown, path: string, seen: Set<string>): void {
  if (typeof v !== 'string' || !ID_PATTERN.test(v)) {
    error(ctx, 'INVALID_ID', path, 'Ids are 1-40 chars of a-z, 0-9, _ or -');
    return;
  }
  if (seen.has(v)) error(ctx, 'DUPLICATE_ID', path, `Duplicate id "${v}"`);
  seen.add(v);
}

function name(ctx: Ctx, v: unknown, path: string): void {
  if (
    typeof v !== 'string' ||
    v.trim().length === 0 ||
    v.length > LIMITS.nameLength ||
    CONTROL_CHARS.test(v)
  ) {
    error(
      ctx,
      'INVALID_NAME',
      path,
      `Names are plain text of 1-${LIMITS.nameLength} characters`,
    );
  }
}

function num(
  ctx: Ctx,
  v: unknown,
  path: string,
  min: number,
  max: number,
): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    error(ctx, 'OUT_OF_RANGE', path, `Expected a number in [${min}, ${max}]`);
    return false;
  }
  return true;
}

function oneOf(
  ctx: Ctx,
  v: unknown,
  allowed: readonly string[],
  path: string,
): void {
  if (typeof v !== 'string' || !allowed.includes(v)) {
    error(ctx, 'INVALID_ENUM', path, `Expected one of: ${allowed.join(', ')}`);
  }
}

/** A point within the coordinate limits; one error per bad vector. */
function vec(ctx: Ctx, v: unknown, path: string, size: 2 | 3): v is number[] {
  if (!Array.isArray(v) || v.length !== size) {
    error(ctx, 'INVALID_TYPE', path, `Expected [${size} numbers]`);
    return false;
  }
  const c = LIMITS.coordinate;
  const ok = v.every(
    (n, i) =>
      typeof n === 'number' &&
      Number.isFinite(n) &&
      // y (height) of a 3D point: 0 up to the tallest level.
      (size === 3 && i === 1
        ? n >= 0 && n <= LIMITS.levelMaxHeight
        : Math.abs(n) <= c),
  );
  if (!ok) error(ctx, 'OUT_OF_RANGE', path, `Coordinates within ±${c} m`);
  return ok;
}

function color(ctx: Ctx, o: Obj, path: string): void {
  if ('color' in o) {
    if (typeof o.color !== 'string' || !HEX_COLOR_PATTERN.test(o.color)) {
      error(ctx, 'INVALID_COLOR', `${path}.color`, 'Colors are #rrggbb');
    }
  }
}

function rotation(ctx: Ctx, v: unknown, path: string): void {
  num(ctx, v, path, -360, 360);
}

function level(ctx: Ctx, v: unknown, path: string, levels: Set<string>): void {
  if (typeof v !== 'string' || !levels.has(v)) {
    error(ctx, 'UNKNOWN_REFERENCE', path, 'No level with this id');
  }
}

/** A collection: an array within its limit, or an error and nothing. */
function list(
  ctx: Ctx,
  root: Obj,
  key: string,
  limit: number,
): unknown[] | null {
  if (!(key in root)) return null; // already reported as MISSING_FIELD
  const v = root[key];
  if (!Array.isArray(v)) {
    error(ctx, 'INVALID_TYPE', key, 'Expected a list');
    return null;
  }
  if (v.length > limit) {
    error(ctx, 'TOO_MANY', key, `At most ${limit} entries`);
    return null;
  }
  return v as unknown[];
}

function serializedBytes(v: unknown): number | null {
  try {
    const s = JSON.stringify(v);
    return new TextEncoder().encode(s).length;
  } catch {
    return null;
  }
}

/**
 * Checks a layout document before anyone stores or draws it. Fails closed:
 * unknown keys, enum values, catalog ids or schema versions are errors, never
 * coerced to a default. Overlapping furniture is only a warning (skip that
 * pass with `{ warnings: false }` when only validity matters).
 */
export function validateLayout(
  input: unknown,
  options: { warnings?: boolean } = {},
): ValidationResult {
  const withWarnings = options.warnings !== false;
  const ctx: Ctx = { errors: [], warnings: [] };
  const fail = (): ValidationResult => ({
    ok: false,
    errors: ctx.errors,
    warnings: ctx.warnings,
  });

  if (!isObj(input)) {
    error(ctx, 'NOT_OBJECT', '', 'A layout is a JSON object');
    return fail();
  }
  const bytes = serializedBytes(input);
  if (bytes === null) {
    error(ctx, 'NOT_SERIALIZABLE', '', 'The layout is not plain JSON');
    return fail();
  }
  if (bytes > LIMITS.bytes) {
    error(ctx, 'TOO_LARGE', '', `At most ${LIMITS.bytes} bytes`);
    return fail();
  }
  if ('schemaVersion' in input && input.schemaVersion !== SCHEMA_VERSION) {
    error(
      ctx,
      'UNSUPPORTED_VERSION',
      'schemaVersion',
      `Only schema version ${SCHEMA_VERSION} is supported`,
    );
    return fail();
  }
  keys(ctx, input, '', [
    'schemaVersion',
    'levels',
    'rooms',
    'walls',
    'items',
    'devices',
  ]);

  // Levels first: everything else refers to them.
  const levelIds = new Set<string>();
  const levelHeight = new Map<string, number>();
  const levels = list(ctx, input, 'levels', LIMITS.levels);
  if (levels && levels.length === 0) {
    error(ctx, 'NO_LEVELS', 'levels', 'A home has at least one level');
  }
  levels?.forEach((l, i) => {
    const p = `levels[${i}]`;
    if (!isObj(l)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(ctx, l, p, ['id', 'name', 'elevation', 'height']);
    id(ctx, l.id, `${p}.id`, levelIds);
    name(ctx, l.name, `${p}.name`);
    num(
      ctx,
      l.elevation,
      `${p}.elevation`,
      -LIMITS.coordinate,
      LIMITS.coordinate,
    );
    const hOk = num(
      ctx,
      l.height,
      `${p}.height`,
      LIMITS.levelMinHeight,
      LIMITS.levelMaxHeight,
    );
    if (hOk && typeof l.id === 'string')
      levelHeight.set(l.id, l.height as number);
  });

  const roomIds = new Set<string>();
  list(ctx, input, 'rooms', LIMITS.rooms)?.forEach((r, i) => {
    const p = `rooms[${i}]`;
    if (!isObj(r)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(ctx, r, p, ['id', 'levelId', 'name', 'kind', 'polygon', 'floor']);
    id(ctx, r.id, `${p}.id`, roomIds);
    level(ctx, r.levelId, `${p}.levelId`, levelIds);
    name(ctx, r.name, `${p}.name`);
    oneOf(ctx, r.kind, ROOM_KINDS, `${p}.kind`);
    oneOf(ctx, r.floor, FLOOR_MATERIALS, `${p}.floor`);
    const poly = r.polygon;
    if (
      !Array.isArray(poly) ||
      poly.length < 3 ||
      poly.length > LIMITS.roomMaxVertices
    ) {
      return error(
        ctx,
        'INVALID_POLYGON',
        `${p}.polygon`,
        `A room has 3-${LIMITS.roomMaxVertices} corners`,
      );
    }
    if (!poly.every((pt, j) => vec(ctx, pt, `${p}.polygon[${j}]`, 2))) return;
    if (!isSimplePolygon(poly as Vec2[])) {
      return error(
        ctx,
        'INVALID_POLYGON',
        `${p}.polygon`,
        'The outline crosses itself or has repeated corners',
      );
    }
    const area = polygonArea(poly as Vec2[]);
    if (area < LIMITS.roomMinArea || area > LIMITS.roomMaxArea) {
      error(
        ctx,
        'INVALID_AREA',
        `${p}.polygon`,
        `A room measures ${LIMITS.roomMinArea}-${LIMITS.roomMaxArea} m²`,
      );
    }
  });

  const wallIds = new Set<string>();
  list(ctx, input, 'walls', LIMITS.walls)?.forEach((w, i) => {
    const p = `walls[${i}]`;
    if (!isObj(w)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(
      ctx,
      w,
      p,
      ['id', 'levelId', 'a', 'b', 'thickness', 'openings'],
      ['height', 'color'],
    );
    id(ctx, w.id, `${p}.id`, wallIds);
    level(ctx, w.levelId, `${p}.levelId`, levelIds);
    const aOk = vec(ctx, w.a, `${p}.a`, 2);
    const bOk = vec(ctx, w.b, `${p}.b`, 2);
    let length: number | null = null;
    if (aOk && bOk) {
      length = segmentLength(w.a as Vec2, w.b as Vec2);
      if (length < MIN_WALL_LENGTH) {
        error(ctx, 'OUT_OF_RANGE', `${p}.b`, 'A wall is at least 0.1 m long');
        length = null;
      }
    }
    num(
      ctx,
      w.thickness,
      `${p}.thickness`,
      LIMITS.wallMinThickness,
      LIMITS.wallMaxThickness,
    );
    let height: number | null =
      typeof w.levelId === 'string'
        ? (levelHeight.get(w.levelId) ?? null)
        : null;
    if ('height' in w) {
      height = num(
        ctx,
        w.height,
        `${p}.height`,
        LIMITS.levelMinHeight,
        LIMITS.levelMaxHeight,
      )
        ? w.height
        : null;
    }
    color(ctx, w, p);
    openings(ctx, w.openings, `${p}.openings`, length, height);
  });

  const itemIds = new Set<string>();
  const placed: { i: number; level: string; box: Box }[] = [];
  list(ctx, input, 'items', LIMITS.items)?.forEach((it, i) => {
    const p = `items[${i}]`;
    if (!isObj(it)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(
      ctx,
      it,
      p,
      ['id', 'levelId', 'catalogId', 'position', 'rotation'],
      ['color'],
    );
    id(ctx, it.id, `${p}.id`, itemIds);
    level(ctx, it.levelId, `${p}.levelId`, levelIds);
    const known = isCatalogId(it.catalogId);
    if (!known) {
      error(ctx, 'UNKNOWN_CATALOG_ID', `${p}.catalogId`, 'Unknown furniture');
    }
    const posOk = vec(ctx, it.position, `${p}.position`, 3);
    rotation(ctx, it.rotation, `${p}.rotation`);
    color(ctx, it, p);
    if (
      known &&
      posOk &&
      typeof it.rotation === 'number' &&
      Number.isFinite(it.rotation) &&
      typeof it.levelId === 'string'
    ) {
      const entry = CATALOG[it.catalogId as keyof typeof CATALOG];
      if (entry.h > FLAT_ITEM_HEIGHT) {
        const pos = it.position as number[];
        placed.push({
          i,
          level: it.levelId,
          box: footprint(pos[0], pos[2], entry.w, entry.d, it.rotation),
        });
      }
    }
  });
  for (let a = 0; withWarnings && a < placed.length; a++) {
    for (let b = a + 1; b < placed.length; b++) {
      const A = placed[a];
      const B = placed[b];
      if (A.level === B.level && overlaps(A.box, B.box)) {
        warn(ctx, 'ITEM_OVERLAP', `items[${B.i}]`, `Overlaps items[${A.i}]`);
      }
    }
  }

  const deviceIds = new Set<string>();
  list(ctx, input, 'devices', LIMITS.devices)?.forEach((d, i) => {
    const p = `devices[${i}]`;
    if (!isObj(d)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(ctx, d, p, ['deviceId', 'levelId', 'position', 'mount', 'rotation']);
    if (typeof d.deviceId !== 'string' || !UUID_PATTERN.test(d.deviceId)) {
      error(ctx, 'INVALID_ID', `${p}.deviceId`, 'Device ids are UUIDs');
    } else if (deviceIds.has(d.deviceId)) {
      error(ctx, 'DUPLICATE_ID', `${p}.deviceId`, 'A device is placed once');
    } else {
      deviceIds.add(d.deviceId);
    }
    level(ctx, d.levelId, `${p}.levelId`, levelIds);
    vec(ctx, d.position, `${p}.position`, 3);
    oneOf(ctx, d.mount, MOUNTS, `${p}.mount`);
    rotation(ctx, d.rotation, `${p}.rotation`);
  });

  if (ctx.errors.length > 0) return fail();
  return {
    ok: true,
    doc: input as unknown as HomeLayoutDoc,
    warnings: ctx.warnings,
  };
}

function openings(
  ctx: Ctx,
  v: unknown,
  path: string,
  wallLength: number | null,
  wallHeight: number | null,
): void {
  if (!Array.isArray(v)) {
    error(ctx, 'INVALID_TYPE', path, 'Expected a list');
    return;
  }
  if (v.length > LIMITS.openingsPerWall) {
    error(ctx, 'TOO_MANY', path, `At most ${LIMITS.openingsPerWall} openings`);
    return;
  }
  const seen = new Set<string>();
  const spans: { i: number; from: number; to: number }[] = [];
  v.forEach((o, i) => {
    const p = `${path}[${i}]`;
    if (!isObj(o)) return error(ctx, 'INVALID_TYPE', p, 'Expected an object');
    keys(
      ctx,
      o,
      p,
      ['id', 'kind', 'offset', 'width', 'height', 'sill'],
      ['hinge'],
    );
    id(ctx, o.id, `${p}.id`, seen);
    oneOf(ctx, o.kind, OPENING_KINDS, `${p}.kind`);
    if ('hinge' in o) oneOf(ctx, o.hinge, HINGES, `${p}.hinge`);
    const offOk = num(ctx, o.offset, `${p}.offset`, 0, LIMITS.coordinate * 2);
    const wOk = num(ctx, o.width, `${p}.width`, 0.1, LIMITS.coordinate * 2);
    const hOk = num(ctx, o.height, `${p}.height`, 0.1, LIMITS.levelMaxHeight);
    const sOk = num(ctx, o.sill, `${p}.sill`, 0, LIMITS.levelMaxHeight);
    if (!(offOk && wOk && hOk && sOk)) return;
    const offset = o.offset as number;
    const width = o.width as number;
    if (
      (wallLength !== null && offset + width > wallLength + EPS) ||
      (wallHeight !== null &&
        (o.sill as number) + (o.height as number) > wallHeight + EPS)
    ) {
      return error(
        ctx,
        'OPENING_OUT_OF_WALL',
        p,
        'The opening does not fit in its wall',
      );
    }
    spans.push({ i, from: offset, to: offset + width });
  });
  spans.sort((a, b) => a.from - b.from);
  for (let k = 1; k < spans.length; k++) {
    if (spans[k].from < spans[k - 1].to - EPS) {
      error(
        ctx,
        'OPENING_OVERLAP',
        `${path}[${spans[k].i}]`,
        'Openings of a wall cannot overlap',
      );
    }
  }
}

interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Axis-aligned box around a w×d footprint rotated by `deg` about (x, z). */
export function footprint(
  x: number,
  z: number,
  w: number,
  d: number,
  deg: number,
): Box {
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  const hx = (c * w + s * d) / 2;
  const hz = (s * w + c * d) / 2;
  return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz };
}

/** Overlap deeper than 1 cm: pieces touching each other are fine. */
function overlaps(a: Box, b: Box): boolean {
  const m = 0.01;
  return (
    a.minX < b.maxX - m &&
    b.minX < a.maxX - m &&
    a.minZ < b.maxZ - m &&
    b.minZ < a.maxZ - m
  );
}

export type MigrationResult =
  { ok: true; doc: unknown } | { ok: false; error: LayoutError };

/**
 * Brings an older document up to the current schema. Only v1 exists, so it
 * passes through; any other version is refused, never guessed at.
 */
export function migrateLayout(input: unknown): MigrationResult {
  if (!isObj(input)) {
    return {
      ok: false,
      error: {
        code: 'NOT_OBJECT',
        path: '',
        message: 'A layout is a JSON object',
      },
    };
  }
  if (input.schemaVersion === SCHEMA_VERSION) return { ok: true, doc: input };
  return {
    ok: false,
    error: {
      code: 'UNSUPPORTED_VERSION',
      path: 'schemaVersion',
      message: `Only schema version ${SCHEMA_VERSION} is supported`,
    },
  };
}
