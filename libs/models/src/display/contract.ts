import { z } from 'zod';

/**
 * The home display API, contract v1 (spec
 * docs/superpowers/specs/2026-12-05-home-display-design.md §2). The platform
 * validates what it produces against these schemas in its tests; the Rust app
 * deserializes the example fixtures in `libs/display-contract/fixtures`.
 *
 * Compatibility: a reader ignores fields it does not know (zod strips them,
 * serde skips them) and treats an unknown kind as `other`; a breaking change
 * bumps `DISPLAY_CONTRACT_VERSION`.
 */
export const DISPLAY_CONTRACT_VERSION = 1;

const vec2 = z.tuple([z.number(), z.number()]);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

// --- Plan (libs/home-layout `planShapes`) ----------------------------------

export const planShapesSchema = z.object({
  viewBox: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  rooms: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      points: z.array(vec2),
      area: z.number(),
      label: vec2,
    }),
  ),
  walls: z.array(z.object({ id: z.string(), pieces: z.array(z.array(vec2)) })),
  openings: z.array(
    z.object({
      id: z.string(),
      wallId: z.string(),
      kind: z.string(),
      a: vec2,
      b: vec2,
      thickness: z.number(),
      swing: z
        .object({
          hinge: vec2,
          closed: vec2,
          open: vec2,
          radius: z.number(),
          sweep: z.union([z.literal(0), z.literal(1)]),
        })
        .optional(),
    }),
  ),
  devices: z.array(z.object({ deviceId: z.string(), at: vec2 })),
});

// --- Scene (libs/home-layout `sceneModel`) ---------------------------------

export const sceneModelSchema = z.object({
  levels: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      elevation: z.number(),
      height: z.number(),
      floors: z.array(
        z.object({
          roomId: z.string(),
          kind: z.string(),
          floor: z.string(),
          polygon: z.array(vec2),
        }),
      ),
      walls: z.array(z.object({ id: z.string(), out: vec2 })),
      boxes: z.array(
        z.object({
          p: vec3,
          r: z.number(),
          s: vec3,
          role: z.string(),
          color: color.optional(),
          wall: z.string().optional(),
        }),
      ),
    }),
  ),
  bounds: z.object({ min: vec3, max: vec3 }).nullable(),
});

// --- Devices ---------------------------------------------------------------

export const displayControlSchema = z.discriminatedUnion('type', [
  z.object({
    property: z.string(),
    type: z.literal('binary'),
    on: scalar,
    off: scalar,
  }),
  z.object({
    property: z.string(),
    type: z.literal('numeric'),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    unit: z.string().optional(),
  }),
  z.object({
    property: z.string(),
    type: z.literal('enum'),
    values: z.array(z.union([z.string(), z.number()])),
  }),
  z.object({
    property: z.string(),
    type: z.literal('color'),
    presets: z.array(color).min(1).max(12),
  }),
]);

/** A room, for grouping devices: `order` sorts the rooms (level, name). */
export const displayRoomSchema = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number().int().nonnegative(),
});
export type DisplayRoom = z.infer<typeof displayRoomSchema>;

export const displayDeviceSchema = z.object({
  id: z.string(),
  uniqueId: z.string(),
  protocol: z.string(),
  name: z.string(),
  kind: z.string(),
  critical: z.boolean(),
  online: z.boolean(),
  /**
   * Its model's picture (https), for the marker; null or absent: its icon.
   * Added in v1: older readers ignore it.
   */
  image: z.string().nullable().optional(),
  /**
   * The room it stands in on the layout, for the display's device cards;
   * null outside every room or not placed. Optional: older platforms send
   * none.
   */
  room: displayRoomSchema.nullable().optional(),
  /** On the image plan, in % of its width and height. */
  pos2d: z.object({ x: z.number(), y: z.number() }).nullable(),
  /** In the 3D layout: world position (the level's elevation included). */
  place3d: z.object({ levelId: z.string(), position: vec3 }).nullable(),
  primary: z
    .object({ property: z.string(), on: scalar, off: scalar })
    .nullable(),
  controls: z.array(displayControlSchema),
  readings: z.array(
    z.object({
      property: z.string(),
      type: z.string(),
      unit: z.string().optional(),
      deviceClass: z.string().optional(),
      /** Binary, when known: the values that mean on (open, detected…) and off. */
      on: scalar.optional(),
      off: scalar.optional(),
    }),
  ),
  /** Its last known values, only the keys its view shows. */
  data: z.record(z.unknown()),
  updatedAt: z.string().nullable(),
});

// --- Snapshot --------------------------------------------------------------

export const displaySnapshotSchema = z.object({
  contract: z.literal(DISPLAY_CONTRACT_VERSION),
  /** sha256 of everything below but `generatedAt`: the ETag. */
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  generatedAt: z.string(),
  home: z.object({
    id: z.string(),
    uniqueId: z.string(),
    name: z.string(),
    timezone: z.string().nullable(),
    connected: z.boolean(),
  }),
  display: z.object({
    id: z.string(),
    name: z.string(),
    language: z.string(),
    allowControl: z.boolean(),
    allowCritical: z.boolean(),
  }),
  palette: z.object({
    rooms: z.record(color),
    floors: z.record(color),
    parts: z.record(color),
    ui: z.record(color),
  }),
  plan: z.object({
    /** What the plan tab opens on: the image, the drawn layout, or nothing. */
    preferred: z.enum(['image', 'layout', 'none']),
    image: z.object({ url: z.string().url() }).nullable(),
    levels: z.array(
      z.object({ id: z.string(), name: z.string(), shapes: planShapesSchema }),
    ),
  }),
  scene: sceneModelSchema.nullable(),
  devices: z.array(displayDeviceSchema),
});

// --- Stream (SSE `data:` lines; same {topic, payload} framing as /sse) -----

export const displayStreamEventSchema = z.discriminatedUnion('topic', [
  z.object({
    topic: z.literal('sensor.data'),
    payload: z.object({
      deviceId: z.string(),
      timestamp: z.union([z.string(), z.number()]),
      data: z.record(z.unknown()),
    }),
  }),
  z.object({
    topic: z.literal('device.availability'),
    payload: z.object({ deviceId: z.string(), online: z.boolean() }),
  }),
  z.object({
    topic: z.literal('home.status'),
    payload: z.object({ connected: z.boolean() }),
  }),
  z.object({
    /** Something the snapshot holds changed: fetch it again (ETag). */
    topic: z.literal('display.model.changed'),
    payload: z.object({}),
  }),
  z.object({
    topic: z.literal('ping'),
    payload: z.object({ timestamp: z.number() }),
  }),
]);

// --- Command ---------------------------------------------------------------

export const DISPLAY_COMMAND_MAX_KEYS = 8;

/** A command: 1 to `DISPLAY_COMMAND_MAX_KEYS` properties. */
const commandSchema = z
  .record(z.unknown())
  .refine(
    (c) =>
      Object.keys(c).length > 0 &&
      Object.keys(c).length <= DISPLAY_COMMAND_MAX_KEYS,
    { message: `1 to ${DISPLAY_COMMAND_MAX_KEYS} properties` },
  );

export const displayCommandRequestSchema = z.object({
  /** A fresh uuid per command: a retry with the same one is not re-sent. */
  requestId: z.string().uuid(),
  deviceId: z.string().uuid(),
  /** Absolute values only (ON/OFF, a position): never a toggle. */
  command: commandSchema,
});

export const displayCommandResponseSchema = z.object({
  requestId: z.string(),
  ok: z.boolean(),
  code: z.string().optional(),
  error: z.string().optional(),
});

// --- Edge upload (hub mode: commands the edge ran for a display) -----------

export const EDGE_DISPLAY_COMMANDS_MAX = 100;

export const edgeDisplayCommandUploadSchema = z.object({
  items: z
    .array(
      z.object({
        requestId: z.string().uuid(),
        displayId: z.string().uuid(),
        protocol: z.string().max(32),
        uniqueId: z.string().min(1).max(128),
        command: commandSchema,
        ok: z.boolean(),
        /** command_executions.code is VARCHAR(40). */
        code: z.string().max(40).optional(),
        executedAt: z.string().datetime(),
      }),
    )
    .max(EDGE_DISPLAY_COMMANDS_MAX),
});

export type DisplayPlanShapes = z.infer<typeof planShapesSchema>;
export type DisplaySceneModel = z.infer<typeof sceneModelSchema>;
export type DisplayDevice = z.infer<typeof displayDeviceSchema>;
export type DisplaySnapshot = z.infer<typeof displaySnapshotSchema>;
export type DisplayStreamEvent = z.infer<typeof displayStreamEventSchema>;
export type DisplayCommandRequest = z.infer<typeof displayCommandRequestSchema>;
export type DisplayCommandResponse = z.infer<
  typeof displayCommandResponseSchema
>;
export type EdgeDisplayCommandUpload = z.infer<
  typeof edgeDisplayCommandUploadSchema
>;
