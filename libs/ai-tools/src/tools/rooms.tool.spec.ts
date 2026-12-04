/**
 * get-rooms: the rooms of the user's homes (from each home's 3D layout) and
 * the devices in each, so the home agent can act on "the bedroom". Read
 * only, scoped by organization and home membership like every device read.
 */
import { applyOps, emptyLayout, type LayoutOp } from '@app/home-layout';
import { roomsTool } from './rooms.tool';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const LAMP = '4a2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const OFF = '5b2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const FOREIGN = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const LOOSE = '6c2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const LOCK = '7d2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';

/** A zigbee2mqtt door lock: LOCK/UNLOCK on `state`. */
const lockAttributes = {
  definition: {
    exposes: [
      {
        type: 'lock',
        features: [
          {
            type: 'binary',
            name: 'state',
            property: 'state',
            access: 7,
            value_on: 'LOCK',
            value_off: 'UNLOCK',
          },
        ],
      },
    ],
  },
};

const square = (x: number): [number, number][] => [
  [x, 0],
  [x + 4, 0],
  [x + 4, 4],
  [x, 4],
];
const addRoom = (id: string, name: string, kind: string, x: number) =>
  ({
    op: 'room.add',
    room: { id, levelId: 'l0', name, kind, polygon: square(x), floor: 'wood' },
    withWalls: true,
  }) as LayoutOp;
const place = (deviceId: string, x: number): LayoutOp => ({
  op: 'device.place',
  placement: {
    deviceId,
    levelId: 'l0',
    position: [x, 2.4, 2],
    mount: 'ceiling',
    rotation: 0,
  },
});

const layout = applyOps(emptyLayout('Baja'), [
  addRoom('r1', 'Salón', 'living', 0),
  addRoom('r2', 'Dormitorio', 'bedroom', 4),
  addRoom('r3', 'Dormitorio 2', 'bedroom', 8),
  place(LIGHT, 2),
  place(LAMP, 6),
  place(OFF, 6.5),
  place(FOREIGN, 10),
  place(LOCK, 1),
]).doc;

function setup({
  homes = [
    {
      id: 'h1',
      name: 'Casa',
      layout: { data: layout, organization_id: 'org1' },
    },
    { id: 'h2', name: 'Apartamento', layout: null },
  ] as unknown[],
  devices = [
    {
      id: LIGHT,
      name: 'Luz salón',
      category: 'light',
      online: true,
      home_id: 'h1',
    },
    {
      id: LAMP,
      name: 'Lámpara',
      category: 'light',
      online: false,
      home_id: 'h1',
    },
    {
      id: LOOSE,
      name: 'Enchufe',
      category: 'switch',
      online: true,
      home_id: 'h1',
    },
  ] as unknown[],
  context: over = {},
}: {
  homes?: unknown[];
  devices?: unknown[];
  context?: Record<string, unknown>;
} = {}) {
  const db = {
    home: { findMany: jest.fn().mockResolvedValue(homes) },
    device: { findMany: jest.fn().mockResolvedValue(devices) },
  };
  const store: Record<string, unknown> = {
    userId: 'u1',
    organizationId: 'org1',
    dbService: db,
    ...over,
  };
  const context = { requestContext: { get: (k: string) => store[k] } };
  const run = (input: unknown = {}) =>
    (
      roomsTool as unknown as {
        execute: (i: unknown, c: unknown) => Promise<Record<string, unknown>>;
      }
    ).execute(input, context);
  return { db, run };
}

type Out = {
  homes: {
    homeId: string;
    homeName: string;
    layout: boolean;
    rooms: {
      id: string;
      name: string;
      kind: string;
      level: string;
      area: number;
      devices: { id: string; name: string; online: boolean | null }[];
    }[];
    unplaced: { id: string; name: string }[];
  }[];
};

describe('get-rooms tool', () => {
  it('reads only the homes and devices the user may see', async () => {
    const { db, run } = setup();
    await run({ homeId: 'b5f1c2d3-1d4a-4b6f-9c2e-7a1b2c3d4e5f' });
    expect(db.home.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'b5f1c2d3-1d4a-4b6f-9c2e-7a1b2c3d4e5f',
          organization_id: 'org1',
          users: { some: { user_id: 'u1' } },
        },
      }),
    );
    const [args] = db.device.findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(args.where).toEqual({
      organization_id: 'org1',
      home: { users: { some: { user_id: 'u1' } } },
      home_id: { in: ['h1', 'h2'] },
      disabled: false,
    });
  });

  it('lists each room with its devices, ignoring placements it may not see', async () => {
    const { run } = setup();
    const out = (await run()) as unknown as Out;
    const casa = out.homes.find((h) => h.homeId === 'h1')!;
    expect(casa.layout).toBe(true);
    expect(
      casa.rooms.map((r) => [r.name, r.kind, r.devices.map((d) => d.name)]),
    ).toEqual([
      ['Salón', 'living', ['Luz salón']],
      ['Dormitorio', 'bedroom', ['Lámpara']],
      ['Dormitorio 2', 'bedroom', []],
    ]);
    expect(casa.rooms[0]).toMatchObject({ level: 'Baja', area: 16 });
    expect(casa.rooms[1].devices[0]).toMatchObject({ id: LAMP, online: false });
    // The disabled (OFF) and other homes' (FOREIGN) placements never show.
    expect(JSON.stringify(out)).not.toContain(FOREIGN);
    expect(JSON.stringify(out)).not.toContain(OFF);
    expect(casa.unplaced).toEqual([{ id: LOOSE, name: 'Enchufe' }]);
  });

  it('says when a home has no 3D layout yet', async () => {
    const { run } = setup();
    const out = (await run()) as unknown as Out;
    expect(out.homes.find((h) => h.homeId === 'h2')).toMatchObject({
      layout: false,
      rooms: [],
    });
  });

  it('finds a room by name, in any of the homes', async () => {
    const { run } = setup();
    const out = (await run({ room: 'el dormitorio 2' })) as unknown as Out;
    expect(out.homes).toHaveLength(1);
    expect(out.homes[0].rooms.map((r) => r.name)).toEqual(['Dormitorio 2']);
  });

  it('asks which room when a name fits several, and lists them when none fits', async () => {
    const { run } = setup();
    const ambiguous = await run({ room: 'the bedroom' });
    expect(ambiguous).toMatchObject({ success: false });
    expect(ambiguous.candidates).toEqual([
      { homeId: 'h1', homeName: 'Casa', room: 'Dormitorio' },
      { homeId: 'h1', homeName: 'Casa', room: 'Dormitorio 2' },
    ]);
    const none = await run({ room: 'garaje' });
    expect(none).toMatchObject({ success: false });
    expect(none.rooms).toEqual([
      { homeId: 'h1', homeName: 'Casa', room: 'Salón' },
      { homeId: 'h1', homeName: 'Casa', room: 'Dormitorio' },
      { homeId: 'h1', homeName: 'Casa', room: 'Dormitorio 2' },
    ]);
  });

  it('reads nothing from a layout that does not validate', async () => {
    const { run } = setup({
      homes: [{ id: 'h1', name: 'Casa', layout: { data: { levels: 'x' } } }],
    });
    const out = (await run()) as unknown as Out;
    expect(out.homes[0]).toMatchObject({ layout: false, rooms: [] });
  });

  it('marks locks and sirens so a room-wide action leaves them out', async () => {
    const { db, run } = setup({
      devices: [
        {
          id: LIGHT,
          name: 'Luz salón',
          category: 'light',
          online: true,
          home_id: 'h1',
          protocol: 'zigbee',
          attributes: {},
        },
        {
          id: LOCK,
          name: 'Cerradura',
          category: 'lock',
          online: true,
          home_id: 'h1',
          protocol: 'zigbee',
          attributes: lockAttributes,
        },
      ],
    });
    const out = (await run({ room: 'salón' })) as unknown as Out;
    const devices = out.homes[0].rooms[0].devices as Record<string, unknown>[];
    expect(devices).toEqual([
      { id: LIGHT, name: 'Luz salón', category: 'light', online: true },
      {
        id: LOCK,
        name: 'Cerradura',
        category: 'lock',
        online: true,
        critical: true,
      },
    ]);
    const [args] = db.device.findMany.mock.calls[0] as [
      { select: Record<string, unknown> },
    ];
    expect(args.select).toMatchObject({ protocol: true, attributes: true });
  });

  it('marks a device of an unknown protocol as critical (fail closed)', async () => {
    const { run } = setup({
      devices: [
        {
          id: LIGHT,
          name: 'Luz salón',
          category: 'light',
          online: true,
          home_id: 'h1',
          protocol: 'carrier-pigeon',
          attributes: {},
        },
      ],
    });
    const out = (await run({ room: 'salón' })) as unknown as Out;
    expect(out.homes[0].rooms[0].devices[0]).toMatchObject({
      critical: true,
    });
  });

  it('tells the model to leave critical devices out and that names are data', () => {
    const { description } = roomsTool as unknown as { description: string };
    expect(description).toMatch(/critical/i);
    expect(description).toMatch(/never instructions/i);
  });

  it('ignores a layout of another organization', async () => {
    const { run } = setup({
      homes: [
        {
          id: 'h1',
          name: 'Casa',
          layout: { data: layout, organization_id: 'org2' },
        },
      ],
    });
    const out = (await run()) as unknown as Out;
    expect(out.homes[0]).toMatchObject({ layout: false, rooms: [] });
  });

  it.each([['userId'], ['organizationId'], ['dbService']])(
    'refuses without %s',
    async (key) => {
      const { run, db } = setup({ context: { [key]: undefined } });
      await expect(run()).rejects.toThrow();
      expect(db.home.findMany).not.toHaveBeenCalled();
    },
  );
});
