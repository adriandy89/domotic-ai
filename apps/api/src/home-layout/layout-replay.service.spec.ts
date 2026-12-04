/**
 * The 24 h replay of the 3D view: the state changes and hourly readings of
 * the devices placed in a home's layout, for members of the home only, and
 * only of devices they may see.
 */
import { applyOps, emptyLayout, type LayoutOp } from '@app/home-layout';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  HomeLayoutReplayService,
  REPLAY_FIELDS,
  REPLAY_MAX_EVENTS,
  REPLAY_MAX_READINGS,
} from './layout-replay.service';

const HOME = 'b5f1c2d3-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const LAMP = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const DOOR = '4a2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const FOREIGN = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const USER = { id: 'u1', role: 'USER', organization_id: 'org1' };
const NOW = new Date('2026-12-04T12:30:00.000Z');

const place = (deviceId: string, x: number): LayoutOp => ({
  op: 'device.place',
  placement: {
    deviceId,
    levelId: 'l0',
    position: [x, 1, 1],
    mount: 'wall',
    rotation: 0,
  },
});
const layout = applyOps(emptyLayout('Baja'), [
  place(LAMP, 1),
  place(DOOR, 2),
  place(FOREIGN, 3),
]).doc;

function setup({
  member = true,
  row = { data: layout, organization_id: 'org1' },
  devices = [{ id: LAMP }, { id: DOOR }],
  events = [],
  hourly = [],
}: {
  member?: boolean;
  row?: unknown;
  devices?: unknown[];
  events?: unknown[];
  hourly?: unknown[];
} = {}) {
  const db = {
    userHome: {
      findFirst: jest.fn().mockResolvedValue(member ? { home_id: HOME } : null),
    },
    homeLayout: { findUnique: jest.fn().mockResolvedValue(row) },
    device: { findMany: jest.fn().mockResolvedValue(devices) },
    deviceStateEvent: { findMany: jest.fn().mockResolvedValue(events) },
    sensorFieldHourly: { findMany: jest.fn().mockResolvedValue(hourly) },
  };
  const service = new HomeLayoutReplayService(db as never);
  return { db, service };
}

const event = (deviceId: string, minutes: number, value: string) => ({
  device_id: deviceId,
  property: 'state',
  prev_value: value === 'ON' ? 'OFF' : 'ON',
  value,
  timestamp: new Date(NOW.getTime() - minutes * 60_000),
});

describe('HomeLayoutReplayService', () => {
  it('reads nothing for someone who is not a member of the home', async () => {
    const { db, service } = setup({ member: false });
    await expect(service.replay(HOME, USER, 24, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.userHome.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user_id: 'u1',
          home_id: HOME,
          home: { organization_id: 'org1' },
        },
      }),
    );
    expect(db.homeLayout.findUnique).not.toHaveBeenCalled();
    expect(db.deviceStateEvent.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['no organization', { ...USER, organization_id: '' }],
    ['no user id', { ...USER, id: '' }],
  ])('refuses a user with %s', async (_label, user) => {
    const { db, service } = setup();
    await expect(service.replay(HOME, user, 24, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.userHome.findFirst).not.toHaveBeenCalled();
  });

  it.each([[0], [25], [1.5], [Number.NaN]])(
    'refuses %s hours (fail closed)',
    async (hours) => {
      const { db, service } = setup();
      await expect(service.replay(HOME, USER, hours, NOW)).rejects.toThrow(
        BadRequestException,
      );
      expect(db.userHome.findFirst).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no layout', null],
    [
      'a layout of another organization',
      { data: layout, organization_id: 'x' },
    ],
    [
      'a layout the engine refuses',
      { data: { levels: 'x' }, organization_id: 'org1' },
    ],
  ])('replays nothing with %s', async (_label, row) => {
    const { db, service } = setup({ row });
    const out = await service.replay(HOME, USER, 24, NOW);
    expect(out).toMatchObject({
      deviceIds: [],
      events: [],
      hourly: [],
      truncated: false,
    });
    expect(db.deviceStateEvent.findMany).not.toHaveBeenCalled();
  });

  it('replays only the placed devices the user may see, in this home', async () => {
    const { db, service } = setup();
    const out = await service.replay(HOME, USER, 24, NOW);
    const [args] = db.device.findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(args.where).toEqual({
      organization_id: 'org1',
      home: { users: { some: { user_id: 'u1' } } },
      home_id: HOME,
      id: { in: [LAMP, DOOR, FOREIGN] },
      disabled: false,
    });
    // The foreign placement is not one of the user's devices: never read.
    expect(out.deviceIds).toEqual([LAMP, DOOR]);
    const [events] = db.deviceStateEvent.findMany.mock.calls[0] as [
      { where: { device_id: { in: string[] } } },
    ];
    expect(events.where.device_id).toEqual({ in: [LAMP, DOOR] });
    const [hourly] = db.sensorFieldHourly.findMany.mock.calls[0] as [
      { where: { device_id: { in: string[] }; field: { in: string[] } } },
    ];
    expect(hourly.where.device_id).toEqual({ in: [LAMP, DOOR] });
    expect(hourly.where.field).toEqual({ in: [...REPLAY_FIELDS] });
  });

  it('replays nothing when none of the placed devices is visible', async () => {
    const { db, service } = setup({ devices: [] });
    const out = await service.replay(HOME, USER, 24, NOW);
    expect(out.deviceIds).toEqual([]);
    expect(db.deviceStateEvent.findMany).not.toHaveBeenCalled();
  });

  it('looks back the hours asked, the readings from the start of that hour', async () => {
    const { db, service } = setup();
    const out = await service.replay(HOME, USER, 6, NOW);
    expect(out.from).toBe('2026-12-04T06:30:00.000Z');
    expect(out.to).toBe(NOW.toISOString());
    const [events] = db.deviceStateEvent.findMany.mock.calls[0] as [
      { where: { timestamp: unknown }; orderBy: unknown },
    ];
    expect(events.where.timestamp).toEqual({
      gte: new Date('2026-12-04T06:30:00.000Z'),
      lte: NOW,
    });
    expect(events.orderBy).toEqual([{ timestamp: 'asc' }, { id: 'asc' }]);
    const [hourly] = db.sensorFieldHourly.findMany.mock.calls[0] as [
      { where: { bucket: unknown } },
    ];
    expect(hourly.where.bucket).toEqual({
      gte: new Date('2026-12-04T06:00:00.000Z'),
      lte: NOW,
    });
  });

  it('sends the changes and readings oldest first, as plain JSON', async () => {
    const { service } = setup({
      events: [event(LAMP, 90, 'ON'), event(LAMP, 30, 'OFF')],
      hourly: [
        {
          device_id: DOOR,
          field: 'temperature',
          bucket: new Date('2026-12-04T11:00:00.000Z'),
          value_avg: 21.25,
        },
      ],
    });
    const out = await service.replay(HOME, USER, 24, NOW);
    expect(out.events).toEqual([
      {
        deviceId: LAMP,
        property: 'state',
        value: 'ON',
        prev: 'OFF',
        at: '2026-12-04T11:00:00.000Z',
      },
      {
        deviceId: LAMP,
        property: 'state',
        value: 'OFF',
        prev: 'ON',
        at: '2026-12-04T12:00:00.000Z',
      },
    ]);
    expect(out.hourly).toEqual([
      {
        deviceId: DOOR,
        field: 'temperature',
        at: '2026-12-04T11:00:00.000Z',
        value: 21.25,
      },
    ]);
    expect(out.truncated).toBe(false);
  });

  it('caps the events and says the replay is cut short', async () => {
    const many = Array.from({ length: REPLAY_MAX_EVENTS + 1 }, (_, i) =>
      event(LAMP, 600 - i * 0.01, i % 2 ? 'OFF' : 'ON'),
    );
    const { db, service } = setup({ events: many });
    const out = await service.replay(HOME, USER, 24, NOW);
    const [args] = db.deviceStateEvent.findMany.mock.calls[0] as [
      { take: number },
    ];
    expect(args.take).toBe(REPLAY_MAX_EVENTS + 1);
    expect(out.events).toHaveLength(REPLAY_MAX_EVENTS);
    expect(out.truncated).toBe(true);
  });

  it('caps the readings keeping the latest hours, and says so', async () => {
    // Read newest first: the oldest reading is the one left out.
    const rows = Array.from({ length: REPLAY_MAX_READINGS + 1 }, (_, i) => ({
      device_id: LAMP,
      field: 'power',
      bucket: new Date(NOW.getTime() - i * 1000),
      value_avg: i,
    }));
    const { db, service } = setup({ hourly: rows });
    const out = await service.replay(HOME, USER, 24, NOW);
    const [args] = db.sensorFieldHourly.findMany.mock.calls[0] as [
      { take: number; orderBy: unknown },
    ];
    expect(args.take).toBe(REPLAY_MAX_READINGS + 1);
    expect(args.orderBy).toEqual([{ bucket: 'desc' }]);
    expect(out.hourly).toHaveLength(REPLAY_MAX_READINGS);
    // Sent oldest first, without the oldest one.
    expect(out.hourly[0].value).toBe(REPLAY_MAX_READINGS - 1);
    expect(out.hourly.at(-1)?.value).toBe(0);
    expect(out.truncated).toBe(true);
  });
});
