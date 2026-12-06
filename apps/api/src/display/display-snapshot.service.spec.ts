/**
 * DisplaySnapshotService — the render model of a display's home: only that
 * home's enabled devices, its plan and 3D scene from the layout, a plan image
 * the display may fetch, and a revision that changes with any of it.
 */
import { displaySnapshotSchema } from '@app/models';
import {
  absoluteImageUrl,
  DisplaySnapshotService,
} from './display-snapshot.service';

const DISPLAY = {
  tokenId: 'd1',
  name: 'Cocina',
  homeId: 'h1',
  homeUniqueId: 'home-u1',
  organizationId: 'org1',
  allowControl: true,
  allowCritical: false,
  language: 'es',
};

const LIGHT_ID = '6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c01';

const layout = {
  schemaVersion: 1,
  levels: [{ id: 'l0', name: 'Planta baja', elevation: 0, height: 2.6 }],
  rooms: [
    {
      id: 'r1',
      levelId: 'l0',
      name: 'Salón',
      kind: 'living',
      floor: 'wood',
      polygon: [
        [0, 0],
        [4, 0],
        [4, 3],
        [0, 3],
      ],
    },
  ],
  walls: [
    {
      id: 'w1',
      levelId: 'l0',
      a: [0, 0],
      b: [4, 0],
      thickness: 0.2,
      openings: [],
    },
  ],
  items: [],
  devices: [
    {
      deviceId: LIGHT_ID,
      levelId: 'l0',
      position: [2, 2.5, 1.5],
      mount: 'ceiling',
      rotation: 0,
    },
  ],
};

const light = {
  id: LIGHT_ID,
  unique_id: 'Luz salón',
  name: 'Luz salón',
  protocol: 'zigbee',
  category: null,
  online: true,
  x: 40,
  y: 55,
  show_on_map: true,
  attributes: {
    definition: {
      model: 'LED1545G12',
      exposes: [
        {
          type: 'light',
          features: [
            {
              type: 'binary',
              name: 'state',
              property: 'state',
              access: 7,
              value_on: 'ON',
              value_off: 'OFF',
            },
            {
              type: 'numeric',
              name: 'brightness',
              property: 'brightness',
              access: 7,
              value_min: 0,
              value_max: 254,
            },
          ],
        },
      ],
    },
  },
  sensorDataLasts: [
    {
      data: { state: 'ON', linkquality: 99 },
      timestamp: new Date('2026-12-05T09:00:00Z'),
    },
  ],
};

function makeDb(
  over: { home?: object; layout?: object | null; devices?: object[] } = {},
) {
  return {
    home: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'h1',
        unique_id: 'home-u1',
        name: 'Casa',
        timezone: 'Europe/Madrid',
        image: null,
        connected: true,
        ...over.home,
      }),
    },
    homeLayout: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          over.layout === undefined
            ? { data: layout, organization_id: 'org1' }
            : over.layout,
        ),
    },
    device: {
      findMany: jest.fn().mockResolvedValue(over.devices ?? [light]),
    },
  };
}

function makeService(db = makeDb(), publicAppUrl = 'https://app.example.com') {
  const config = { get: jest.fn(() => publicAppUrl) };
  return { service: new DisplaySnapshotService(db as any, config as any), db };
}

describe('DisplaySnapshotService', () => {
  it('builds a snapshot that follows the contract', async () => {
    const { service } = makeService();
    const snapshot = await service.build(DISPLAY);
    expect(displaySnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(snapshot.display).toEqual({
      id: 'd1',
      name: 'Cocina',
      language: 'es',
      allowControl: true,
      allowCritical: false,
    });
    expect(snapshot.home).toEqual({
      id: 'h1',
      uniqueId: 'home-u1',
      name: 'Casa',
      timezone: 'Europe/Madrid',
      connected: true,
    });
  });

  it("gives each device its model's picture, as the web shows it", async () => {
    const { service } = makeService();
    const snapshot = await service.build(DISPLAY);
    expect(snapshot.devices.find((d) => d.id === LIGHT_ID)?.image).toBe(
      'https://www.zigbee2mqtt.io/images/devices/LED1545G12.png',
    );
  });

  it('reads only the enabled devices of the display home and organization', async () => {
    const { service, db } = makeService();
    await service.build(DISPLAY);
    expect(db.home.findFirst.mock.calls[0][0].where).toEqual({
      id: 'h1',
      organization_id: 'org1',
    });
    expect(db.device.findMany.mock.calls[0][0].where).toEqual({
      organization_id: 'org1',
      home_id: 'h1',
      disabled: false,
    });
  });

  it('fails when the home is gone', async () => {
    const db = makeDb();
    db.home.findFirst.mockResolvedValue(null);
    const { service } = makeService(db);
    await expect(service.build(DISPLAY)).rejects.toThrow();
  });

  it('draws the plan and the scene from the layout, and places the device', async () => {
    const { service } = makeService();
    const snapshot = await service.build(DISPLAY);
    expect(snapshot.plan.preferred).toBe('layout');
    expect(snapshot.plan.levels.map((l) => l.id)).toEqual(['l0']);
    expect(snapshot.plan.levels[0].shapes.rooms[0].name).toBe('Salón');
    expect(snapshot.scene?.levels[0].floors).toHaveLength(1);
    const [device] = snapshot.devices;
    expect(device).toMatchObject({
      id: LIGHT_ID,
      kind: 'light',
      pos2d: { x: 40, y: 55 },
      place3d: { levelId: 'l0', position: [2, 2.5, 1.5] },
      room: { id: 'r1', name: 'Salón', order: 0 },
      primary: { property: 'state', on: 'ON', off: 'OFF' },
      // Only what its view shows: no radio noise.
      data: { state: 'ON' },
      updatedAt: '2026-12-05T09:00:00.000Z',
    });
  });

  it('opens on the image plan when there is one, made absolute', async () => {
    const db = makeDb({ home: { image: '/homes/home-3.jpg' } });
    const { service } = makeService(db);
    const snapshot = await service.build(DISPLAY);
    expect(snapshot.plan.preferred).toBe('image');
    expect(snapshot.plan.image).toEqual({
      url: 'https://app.example.com/homes/home-3.jpg',
    });
  });

  it('has no plan nor scene without a layout or an image', async () => {
    const db = makeDb({ layout: null });
    const { service } = makeService(db);
    const snapshot = await service.build(DISPLAY);
    expect(snapshot.plan).toEqual({
      preferred: 'none',
      image: null,
      levels: [],
    });
    expect(snapshot.scene).toBeNull();
    expect(snapshot.devices[0].place3d).toBeNull();
    expect(snapshot.devices[0].room).toBeNull();
  });

  it('ignores a layout of another organization or one that does not validate', async () => {
    for (const row of [
      { data: layout, organization_id: 'org2' },
      { data: { ...layout, schemaVersion: 99 }, organization_id: 'org1' },
      { data: { ...layout, rooms: 'nope' }, organization_id: 'org1' },
    ]) {
      const { service } = makeService(makeDb({ layout: row }));
      const snapshot = await service.build(DISPLAY);
      expect(snapshot.scene).toBeNull();
      expect(snapshot.plan.levels).toEqual([]);
    }
  });

  it('keeps the revision while nothing changes, and changes it when a device does', async () => {
    const a = await makeService().service.build(DISPLAY);
    const b = await makeService().service.build(DISPLAY);
    expect(a.revision).toBe(b.revision);
    expect(a.generatedAt).toBeDefined();
    const changed = makeDb({
      devices: [
        {
          ...light,
          sensorDataLasts: [
            {
              data: { state: 'OFF' },
              timestamp: new Date('2026-12-05T09:01:00Z'),
            },
          ],
        },
      ],
    });
    const c = await makeService(changed).service.build(DISPLAY);
    expect(c.revision).not.toBe(a.revision);
  });
});

describe('absoluteImageUrl', () => {
  it.each([
    [
      '/homes/home-3.jpg',
      'https://app.example.com',
      'https://app.example.com/homes/home-3.jpg',
    ],
    [
      'https://cdn.example.org/plan.png',
      'https://app.example.com',
      'https://cdn.example.org/plan.png',
    ],
    [
      '/homes/home-1.jpg',
      'http://localhost:5173',
      'http://localhost:5173/homes/home-1.jpg',
    ],
  ])('makes %s fetchable', (image, base, expected) => {
    expect(absoluteImageUrl(image, base)).toBe(expected);
  });

  it.each([
    [
      'plain http',
      'http://cdn.example.org/plan.png',
      'https://app.example.com',
    ],
    ['a data URL', 'data:image/png;base64,AAAA', 'https://app.example.com'],
    [
      'credentials',
      'https://user:pass@cdn.example.org/p.png',
      'https://app.example.com',
    ],
    ['a relative path without a public origin', '/homes/home-1.jpg', undefined],
    [
      'a relative path on a plain-http public origin',
      '/homes/home-1.jpg',
      'http://app.example.com',
    ],
    ['nothing', '', 'https://app.example.com'],
    ['garbage', 'http://[nope', 'https://app.example.com'],
  ])('drops %s', (_, image, base) => {
    expect(absoluteImageUrl(image, base)).toBeNull();
  });
});
