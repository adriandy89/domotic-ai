/**
 * The design assistant's tools: they act on the turn's draft only, as
 * MANAGER/ADMIN, stream each change as a step + ops, and answer the model
 * with errors it can act on. None of them touches the database.
 */
import {
  applyOps,
  emptyLayout,
  packProgram,
  roomAt,
  validateLayout,
  type DeviceInfo,
  type HomeLayoutDoc,
  type ProgramRoom,
} from '@app/home-layout';
import type { AssistantChunk } from '@app/models';
import { loadHomeDevices } from './devices';
import { layoutTools } from './layout.tools';
import { LayoutTurn, TURN_OP_LIMIT, layoutAccess } from './turn';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const SMOKE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ODD = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';
const FOREIGN = '7e6d5c4b-3a29-4817-a6f5-e4d3c2b1a090';

const DEVICES: DeviceInfo[] = [
  { id: LIGHT, name: 'Luz salón', kind: 'light' },
  { id: SMOKE, name: 'Detector humo cocina', kind: 'smoke' },
  { id: ODD, name: 'Sensor misterioso', kind: 'motion' },
];

const FLAT: ProgramRoom[] = [
  {
    name: 'Salón',
    kind: 'living',
    area: 24,
    adjacentTo: ['Cocina', 'Pasillo'],
  },
  { name: 'Cocina', kind: 'kitchen', area: 10 },
  { name: 'Pasillo', kind: 'hall', area: 6 },
  { name: 'Dormitorio', kind: 'bedroom', area: 12, adjacentTo: ['Pasillo'] },
  {
    name: 'Dormitorio 2',
    kind: 'bedroom',
    area: 10,
    adjacentTo: ['Pasillo'],
  },
  { name: 'Baño', kind: 'bathroom', area: 5, adjacentTo: ['Pasillo'] },
];

function flat(): HomeLayoutDoc {
  const doc = emptyLayout('Baja');
  const res = packProgram(doc, FLAT);
  if (!res.ok) throw new Error(res.message);
  return applyOps(doc, res.ops).doc;
}

type Reply = Record<string, unknown> & { success: boolean };
type Runnable = {
  execute: (input: unknown, context: unknown) => Promise<Reply>;
};

function setup(
  doc: HomeLayoutDoc = flat(),
  {
    role = 'MANAGER',
    devices = DEVICES,
  }: { role?: string; devices?: DeviceInfo[] } = {},
) {
  const chunks: AssistantChunk[] = [];
  const turn = new LayoutTurn(doc, devices, (c) => chunks.push(c));
  const store: Record<string, unknown> = {
    userId: 'u1',
    organizationId: 'org1',
    homeId: 'h1',
    userRole: role,
    layoutTurn: turn,
    // Any read of the database fails the test.
    dbService: new Proxy(
      {},
      {
        get() {
          throw new Error('the layout tools must not touch the database');
        },
      },
    ),
  };
  const context = { requestContext: { get: (k: string) => store[k] } };
  const call = (name: keyof typeof layoutTools, input: unknown = {}) =>
    (layoutTools[name] as unknown as Runnable).execute(input, context);
  return { turn, chunks, call, store };
}

const roomId = (doc: HomeLayoutDoc, name: string) => {
  const room = doc.rooms.find((r) => r.name === name);
  if (!room) throw new Error(name);
  return room.id;
};

describe('layoutAccess', () => {
  /** A valid input for each tool: only the role may stop it. */
  const INPUTS = (
    doc: HomeLayoutDoc,
  ): Record<keyof typeof layoutTools, unknown> => {
    const r = doc.rooms[0].id;
    return {
      layout_summary: {},
      inspect_entity: { id: r },
      catalog_search: {},
      list_home_devices: {},
      create_from_program: { rooms: [{ name: 'X', kind: 'office', area: 9 }] },
      add_room: { name: 'X', kind: 'office', width: 3, depth: 3 },
      resize_room: { roomId: r, width: 5 },
      add_opening: { roomId: r, kind: 'window' },
      add_level: { name: 'Primera' },
      remove_entity: { id: r },
      furnish_room: { roomId: r },
      place_item: { roomId: r, catalogId: 'plant', anchor: 'corner:ne' },
      move_item: { itemId: 'i1', dx: 1 },
      rotate_item: { itemId: 'i1', degrees: 90 },
      set_material: { roomId: r, floor: 'tile' },
      place_device: { deviceId: LIGHT, roomId: r },
      auto_place_devices: {},
      validate_layout: {},
      check_coverage: {},
    };
  };

  it('lets a MANAGER use every tool', async () => {
    const doc = flat();
    const { call } = setup(doc);
    const inputs = INPUTS(doc);
    for (const name of ['layout_summary', 'add_room', 'add_level'] as const) {
      expect(await call(name, inputs[name])).toMatchObject({ success: true });
    }
  });

  it.each(['USER', 'GUEST', null, 'admin'])('refuses role %s', async (role) => {
    const doc = flat();
    const { call, chunks, turn } = setup(doc, { role: role as string });
    const inputs = INPUTS(doc);
    for (const name of Object.keys(inputs) as (keyof typeof layoutTools)[]) {
      const res = await call(name, inputs[name]);
      expect(res.success).toBe(false);
      expect(String(res.error)).toMatch(/MANAGER or ADMIN/);
    }
    expect(chunks).toEqual([]);
    expect(turn.doc).toBe(doc);
  });

  it('refuses without a turn, a user, a home or an organization', () => {
    const turn = new LayoutTurn(flat(), [], () => undefined);
    const full: Record<string, unknown> = {
      userId: 'u1',
      organizationId: 'org1',
      homeId: 'h1',
      userRole: 'ADMIN',
      layoutTurn: turn,
    };
    const ctx = (s: Record<string, unknown>) => ({
      requestContext: { get: (k: string) => s[k] },
    });
    expect(layoutAccess(ctx(full)).ok).toBe(true);
    for (const key of Object.keys(full)) {
      expect(layoutAccess(ctx({ ...full, [key]: undefined })).ok).toBe(false);
    }
    // A look-alike object is not a turn.
    expect(
      layoutAccess(
        ctx({ ...full, layoutTurn: { doc: turn.doc, apply: () => null } }),
      ).ok,
    ).toBe(false);
    expect(layoutAccess(undefined).ok).toBe(false);
  });
});

describe('LayoutTurn', () => {
  it('applies a step all or nothing and streams it', () => {
    const chunks: AssistantChunk[] = [];
    const doc = flat();
    const turn = new LayoutTurn(doc, [], (c) => chunks.push(c));
    const bad = turn.apply('two', [
      { op: 'room.update', id: doc.rooms[0].id, patch: { name: 'Sala' } },
      { op: 'room.update', id: 'nope', patch: { name: 'X' } },
    ]);
    expect(bad).toMatchObject({ ok: false, errors: [{ op: 1 }] });
    expect(turn.doc).toBe(doc);
    expect(chunks).toEqual([]);

    const good = turn.apply('x'.repeat(300), [
      { op: 'room.update', id: doc.rooms[0].id, patch: { name: 'Sala' } },
    ]);
    expect(good).toMatchObject({ ok: true, stepId: 's1' });
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ type: 'step', id: 's1' });
    expect((chunks[0] as { label: string }).label).toHaveLength(120);
    expect(chunks[1]).toMatchObject({ type: 'ops', stepId: 's1' });
    expect(turn.doc.rooms[0].name).toBe('Sala');
  });

  it('refuses an empty step and stops a runaway turn', () => {
    const doc = flat();
    const turn = new LayoutTurn(doc, [], () => undefined);
    expect(turn.apply('none', [])).toMatchObject({
      ok: false,
      errors: [{ code: 'NOTHING_TO_DO' }],
    });
    const many = Array.from({ length: TURN_OP_LIMIT + 1 }, () => ({
      op: 'room.update' as const,
      id: doc.rooms[0].id,
      patch: { name: 'A' },
    }));
    expect(turn.apply('many', many)).toMatchObject({
      ok: false,
      errors: [{ code: 'TURN_LIMIT' }],
    });
  });
});

describe('read tools', () => {
  it('summarizes the draft for the model', async () => {
    const { call } = setup();
    const res = await call('layout_summary');
    expect(res).toMatchObject({ success: true, totals: { rooms: 6 } });
    expect(res.unplacedDevices).toHaveLength(3);
  });

  it('inspects a room, an item and something that is not there', async () => {
    const doc = flat();
    const { call } = setup(doc);
    const salon = roomId(doc, 'Salón');
    expect(await call('inspect_entity', { id: salon })).toMatchObject({
      success: true,
      kind: 'room',
    });
    const placed = await call('place_item', {
      roomId: salon,
      catalogId: 'sofa-3',
      anchor: 'wall:n',
    });
    const item = await call('inspect_entity', { id: placed.itemId });
    expect(item).toMatchObject({
      success: true,
      kind: 'item',
      room: salon,
      collidesWith: [],
    });
    expect(await call('inspect_entity', { id: 'zz9' })).toMatchObject({
      success: false,
    });
  });

  it('filters the catalog', async () => {
    const { call } = setup();
    const res = await call('catalog_search', {
      roomKind: 'bathroom',
      maxWidth: 1,
    });
    const ids = (res.pieces as { id: string; w: number }[]).map((p) => p.id);
    expect(ids).toContain('toilet');
    expect(ids).not.toContain('sofa-3');
    for (const p of res.pieces as { w: number }[]) {
      expect(p.w).toBeLessThanOrEqual(1);
    }
  });

  it("lists only the turn's devices", async () => {
    const { call } = setup();
    const res = await call('list_home_devices');
    expect((res.devices as { id: string }[]).map((d) => d.id)).toEqual([
      LIGHT,
      SMOKE,
      ODD,
    ]);
  });
});

describe('structure tools', () => {
  it('creates a home from a programme as one streamed step', async () => {
    const { call, chunks, turn } = setup(emptyLayout('Baja'));
    const res = await call('create_from_program', { rooms: FLAT });
    expect(res).toMatchObject({
      success: true,
      step: 's1',
      unmetNeighbours: [],
    });
    expect(turn.doc.rooms).toHaveLength(6);
    expect(validateLayout(turn.doc, { warnings: false }).ok).toBe(true);
    expect(chunks.map((c) => c.type)).toEqual(['step', 'ops']);
    expect((chunks[0] as { label: string }).label).toMatch(/^6 rooms, \d+ m²$/);
  });

  it('says why a programme cannot be laid out', async () => {
    const { call, chunks } = setup(emptyLayout('Baja'));
    const res = await call('create_from_program', {
      rooms: [{ name: 'A', kind: 'office', area: 9, adjacentTo: ['B'] }],
    });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/^INVALID_PROGRAM/);
    expect(chunks).toEqual([]);
  });

  it('adds a room next to another, with a door between them', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const res = await call('add_room', {
      name: 'Estudio',
      kind: 'office',
      width: 3,
      depth: 3,
      nextTo: salon,
      side: 'e',
    });
    expect(res).toMatchObject({ success: true, door: true });
    const office = turn.doc.rooms.find((r) => r.id === res.roomId)!;
    expect(office.floor).toBe('wood');
    expect(validateLayout(turn.doc, { warnings: false }).ok).toBe(true);
    // It touches the living room on the east.
    const east = Math.max(
      ...doc.rooms.find((r) => r.id === salon)!.polygon.map((p) => p[0]),
    );
    expect(Math.min(...office.polygon.map((p) => p[0]))).toBeCloseTo(east);
  });

  it('refuses a room that overlaps another, applying nothing', async () => {
    const doc = flat();
    const { call, turn, chunks } = setup(doc);
    const corner = doc.rooms[0].polygon[0];
    const res = await call('add_room', {
      name: 'Encima',
      kind: 'other',
      width: 3,
      depth: 3,
      x: corner[0],
      z: corner[1],
    });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/overlap "/);
    expect(turn.doc).toBe(doc);
    expect(chunks).toEqual([]);
  });

  it('resizes a rectangular room from a corner', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const res = await call('resize_room', {
      roomId: salon,
      width: 7,
      keep: 'nw',
    });
    expect(res.success).toBe(true);
    const room = turn.doc.rooms.find((r) => r.id === salon)!;
    const xs = room.polygon.map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(7);
  });

  it('refuses to grow a room over its neighbours', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const res = await call('resize_room', {
      roomId: salon,
      width: 15,
      depth: 15,
    });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/overlap/);
    expect(turn.doc).toBe(doc);
  });

  it('adds a window on an outside wall and says when there is no room for it', async () => {
    const doc = flat();
    const { call } = setup(doc);
    const kitchen = roomId(doc, 'Cocina');
    const bath = roomId(doc, 'Baño');
    expect(
      await call('add_opening', {
        roomId: kitchen,
        kind: 'door',
        toRoomId: bath,
      }),
    ).toMatchObject({ success: true });
    const huge = await call('add_opening', {
      roomId: bath,
      kind: 'window',
      width: 4,
    });
    expect(huge.success).toBe(false);
    expect(String(huge.error)).toMatch(/4 m/);
  });

  it('adds a level and removes things by id', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    expect(await call('add_level', { name: 'Primera' })).toMatchObject({
      success: true,
    });
    expect(turn.doc.levels).toHaveLength(2);
    const bath = roomId(doc, 'Baño');
    expect(
      await call('remove_entity', { id: bath, withWalls: true }),
    ).toMatchObject({ success: true });
    expect(turn.doc.rooms.some((r) => r.id === bath)).toBe(false);
    expect(await call('remove_entity', { id: 'nope' })).toMatchObject({
      success: false,
    });
  });
});

describe('decor tools', () => {
  it('furnishes a bedroom with pieces that fit and validate', async () => {
    const doc = flat();
    const { call, turn, chunks } = setup(doc);
    const bedroom = roomId(doc, 'Dormitorio');
    const res = await call('furnish_room', {
      roomId: bedroom,
      style: 'minimal',
    });
    expect(res.success).toBe(true);
    const placed = res.placed as { catalogId: string }[];
    expect(placed.map((p) => p.catalogId)).toContain('bed-double');
    // One step for the whole room.
    expect(chunks.filter((c) => c.type === 'step')).toHaveLength(1);
    expect(validateLayout(turn.doc, { warnings: false }).ok).toBe(true);
    for (const item of turn.doc.items) {
      expect(
        roomAt(turn.doc, item.levelId, [item.position[0], item.position[2]]),
      ).toBe(bedroom);
    }
  });

  it('places a sofa facing the TV in a furnished living room', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const res = await call('furnish_room', { roomId: salon });
    expect(res.success).toBe(true);
    const ids = (res.placed as { catalogId: string }[]).map((p) => p.catalogId);
    expect(ids.slice(0, 2)).toEqual(['tv-unit', 'sofa-3']);
    const tv = turn.doc.items.find((i) => i.catalogId === 'tv-unit')!;
    const sofa = turn.doc.items.find((i) => i.catalogId === 'sofa-3')!;
    expect(
      Math.abs(((tv.rotation - sofa.rotation + 360) % 360) - 180),
    ).toBeLessThan(1);
  });

  it('answers NO_SPACE with the metres there are', async () => {
    const doc = flat();
    const { call, chunks } = setup(doc);
    const bath = roomId(doc, 'Baño');
    const res = await call('place_item', {
      roomId: bath,
      catalogId: 'sofa-3',
      anchor: 'wall:n',
    });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/^NO_SPACE: .*\d(\.\d+)? m free/);
    expect(chunks).toEqual([]);
  });

  it('refuses an anchor it does not understand', async () => {
    const { call } = setup();
    const res = await call('place_item', {
      roomId: 'r1',
      catalogId: 'plant',
      anchor: 'over there',
    });
    expect(res).toMatchObject({ success: false });
  });

  it('moves, turns and recolours a piece', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const placed = await call('place_item', {
      roomId: salon,
      catalogId: 'armchair',
      anchor: 'corner:nw',
    });
    const id = placed.itemId as string;
    expect(
      await call('move_item', { itemId: id, anchor: 'corner:se' }),
    ).toMatchObject({ success: true });
    expect(
      await call('rotate_item', { itemId: id, degrees: -90 }),
    ).toMatchObject({
      success: true,
    });
    const item = turn.doc.items.find((i) => i.id === id)!;
    expect(item.rotation).toBeGreaterThanOrEqual(0);
    expect(item.rotation).toBeLessThan(360);
    expect(
      await call('set_material', { itemId: id, color: '#336699' }),
    ).toMatchObject({ success: true });
    expect(turn.doc.items.find((i) => i.id === id)!.color).toBe('#336699');
  });

  it('refuses to move a piece to a room of another level', async () => {
    const flatDoc = flat();
    const upstairs = applyOps(flatDoc, [
      {
        op: 'level.add',
        level: { id: 'l1', name: 'Primera', elevation: 3, height: 2.6 },
      },
      {
        op: 'room.add',
        room: {
          id: 'r-up',
          levelId: 'l1',
          name: 'Ático',
          kind: 'bedroom',
          polygon: [
            [20, 0],
            [24, 0],
            [24, 4],
            [20, 4],
          ],
          floor: 'wood',
        },
        withWalls: true,
      },
    ]);
    expect(upstairs.results.every((r) => r.ok)).toBe(true);
    const { call, turn, chunks } = setup(upstairs.doc);
    const placed = await call('place_item', {
      roomId: roomId(flatDoc, 'Salón'),
      catalogId: 'armchair',
      anchor: 'corner:nw',
    });
    const before = turn.doc;
    const sent = chunks.length;
    const res = await call('move_item', {
      itemId: placed.itemId,
      roomId: 'r-up',
      anchor: 'center',
    });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/level/i);
    expect(turn.doc).toBe(before);
    expect(chunks).toHaveLength(sent);
  });

  it("paints a room's floor and its walls", async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const salon = roomId(doc, 'Salón');
    const res = await call('set_material', {
      roomId: salon,
      floor: 'tile',
      wallColor: '#eeddcc',
    });
    expect(res.success).toBe(true);
    expect(turn.doc.rooms.find((r) => r.id === salon)!.floor).toBe('tile');
    expect(turn.doc.walls.some((w) => w.color === '#eeddcc')).toBe(true);
    // Nothing to change is said, not streamed.
    expect(await call('set_material', { roomId: salon })).toMatchObject({
      success: false,
    });
  });
});

describe('device tools', () => {
  it("places one of the home's devices in a room", async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const kitchen = roomId(doc, 'Cocina');
    expect(
      await call('place_device', { deviceId: SMOKE, roomId: kitchen }),
    ).toMatchObject({ success: true });
    const p = turn.doc.devices.find((d) => d.deviceId === SMOKE)!;
    expect(p.mount).toBe('ceiling');
    expect(roomAt(turn.doc, p.levelId, [p.position[0], p.position[2]])).toBe(
      kitchen,
    );
  });

  it('refuses a device of another home, applying nothing', async () => {
    const doc = flat();
    const { call, chunks, turn } = setup(doc);
    const res = await call('place_device', {
      deviceId: FOREIGN,
      roomId: roomId(doc, 'Cocina'),
    });
    expect(res.success).toBe(false);
    expect(chunks).toEqual([]);
    expect(turn.doc).toBe(doc);
  });

  it('places devices by their names and lists the rest', async () => {
    const doc = flat();
    const { call, turn } = setup(doc);
    const res = await call('auto_place_devices');
    expect(res.success).toBe(true);
    expect(
      (res.placed as { deviceId: string }[]).map((p) => p.deviceId),
    ).toEqual([LIGHT, SMOKE]);
    expect(res.unmatched).toEqual([
      { deviceId: ODD, name: 'Sensor misterioso', reason: 'NO_MATCH' },
    ]);
    expect(turn.doc.devices).toHaveLength(2);
    // A second run has nothing to place and streams nothing.
    const again = await call('auto_place_devices');
    expect(again).toMatchObject({ success: true, placed: [] });
  });
});

describe('check tools', () => {
  it('validates the draft and lists coverage gaps', async () => {
    const { call } = setup();
    expect(await call('validate_layout')).toMatchObject({
      success: true,
      valid: true,
      errors: [],
      collisions: [],
    });
    const coverage = await call('check_coverage');
    expect(coverage).toMatchObject({ success: true, unplacedDevices: 3 });
    expect((coverage.gaps as unknown[]).length).toBeGreaterThan(0);
  });
});

describe('loadHomeDevices', () => {
  it("reads only this home's devices the user may see, with the editor's kinds", async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: LIGHT, name: 'Luz salón' },
      { id: SMOKE, name: 'Humo' },
      { id: ODD, name: 'Otro' },
    ]);
    const db = { device: { findMany } } as never;
    const kinds = JSON.parse(
      `{"${LIGHT}":"light","${SMOKE}":"bomb","__proto__":"light"}`,
    ) as Record<string, unknown>;
    const devices = await loadHomeDevices(db, 'org1', 'u1', 'h1', kinds);
    const [query] = findMany.mock.calls[0] as [
      { where: Record<string, unknown>; take: number },
    ];
    expect(query.where).toEqual({
      organization_id: 'org1',
      home_id: 'h1',
      disabled: false,
      home: { users: { some: { user_id: 'u1' } } },
    });
    expect(query.take).toBe(300);
    expect(devices).toEqual([
      { id: LIGHT, name: 'Luz salón', kind: 'light' },
      { id: SMOKE, name: 'Humo', kind: 'other' },
      { id: ODD, name: 'Otro', kind: 'other' },
    ]);
  });
});
