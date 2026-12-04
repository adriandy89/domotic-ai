/**
 * HomeLayoutService — the 3D layout of a home. Only members of the home (in
 * the user's organization) read it; only MANAGER/ADMIN members write it, with
 * a document the engine accepts, devices of that very home, and the version
 * they started from (409 otherwise). Saves notify the home's members.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { DbService } from '@app/db';
import { buildTemplate } from '@app/home-layout';
import type { HomeLayoutDoc } from '@app/home-layout';
import type { NatsClientService } from '@app/nats-client';
import { HomeLayoutService } from './home-layout.service';

const LIGHT = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
const UPDATED = new Date('2026-12-04T10:00:00Z');

/** The n-th argument of a mock's first call, typed by the caller. */
const firstCallArg = <T>(fn: jest.Mock, n = 0): T =>
  (fn.mock.calls as unknown[][])[0][n] as T;

const user = (role = 'MANAGER', organization_id = 'org1') => ({
  id: 'u1',
  role,
  organization_id,
});

function withLight(): HomeLayoutDoc {
  const doc = buildTemplate('studio');
  return {
    ...doc,
    devices: [
      {
        deviceId: LIGHT,
        levelId: 'l0',
        position: [2, 2.55, 2],
        mount: 'ceiling',
        rotation: 0,
      },
    ],
  };
}

function makeService(
  opts: {
    member?: boolean;
    layout?: {
      data: unknown;
      version: number;
      organization_id?: string;
    } | null;
    devicesFound?: number;
    updated?: number;
    createError?: unknown;
  } = {},
) {
  const {
    member = true,
    layout = null,
    devicesFound = 1,
    updated = 1,
    createError,
  } = opts;
  const db = {
    userHome: {
      findFirst: jest.fn().mockResolvedValue(member ? { home_id: 'h1' } : null),
      findMany: jest
        .fn()
        .mockResolvedValue([{ user_id: 'u1' }, { user_id: 'u2' }]),
    },
    homeLayout: {
      findUnique: jest.fn().mockResolvedValue(
        layout
          ? {
              data: layout.data,
              version: layout.version,
              updated_at: UPDATED,
              organization_id: layout.organization_id ?? 'org1',
            }
          : null,
      ),
      create: createError
        ? jest.fn().mockRejectedValue(createError)
        : jest.fn().mockResolvedValue({ version: 1, updated_at: UPDATED }),
      updateMany: jest.fn().mockResolvedValue({ count: updated }),
    },
    device: { count: jest.fn().mockResolvedValue(devicesFound) },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const service = new HomeLayoutService(
    db as unknown as DbService,
    nats as unknown as NatsClientService,
  );
  return { service, db, nats };
}

describe('HomeLayoutService.get', () => {
  it('returns the layout to a member of the home', async () => {
    const data = buildTemplate('studio');
    const { service, db } = makeService({ layout: { data, version: 3 } });
    await expect(service.get('h1', user('GUEST'))).resolves.toEqual({
      layout: { data, version: 3, updated_at: UPDATED },
    });
    // Membership is checked within the user's organization.
    expect(db.userHome.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user_id: 'u1',
          home_id: 'h1',
          home: { organization_id: 'org1' },
        },
      }),
    );
  });

  it('returns null when the home has no layout yet', async () => {
    const { service } = makeService();
    await expect(service.get('h1', user())).resolves.toEqual({ layout: null });
  });

  it('hides the home from non-members and other organizations (404)', async () => {
    const { service, db } = makeService({ member: false });
    await expect(service.get('h1', user())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.homeLayout.findUnique).not.toHaveBeenCalled();
  });

  it('never returns a layout row of another organization', async () => {
    const { service } = makeService({
      layout: { data: {}, version: 1, organization_id: 'org2' },
    });
    await expect(service.get('h1', user())).resolves.toEqual({ layout: null });
  });

  it('fails closed without ids', async () => {
    const { service, db } = makeService();
    await expect(
      service.get('h1', { id: '', role: 'ADMIN', organization_id: '' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.userHome.findFirst).not.toHaveBeenCalled();
  });
});

describe('HomeLayoutService.put', () => {
  it('creates the first version and tells the members', async () => {
    const { service, db, nats } = makeService();
    const data = withLight();
    await expect(
      service.put('h1', user(), { data, baseVersion: 0 }),
    ).resolves.toEqual({ ok: true, version: 1 });
    const created = firstCallArg<{ data: Record<string, unknown> }>(
      db.homeLayout.create,
    );
    expect(created.data).toMatchObject({
      home_id: 'h1',
      organization_id: 'org1',
      version: 1,
      updated_by: 'u1',
      data,
    });
    expect(nats.emit).toHaveBeenCalledWith('home.layout.updated', {
      homeId: 'h1',
      version: 1,
      userIds: ['u1', 'u2'],
    });
  });

  it('bumps the version with a compare-and-swap on the base version', async () => {
    const { service, db, nats } = makeService();
    await expect(
      service.put('h1', user('ADMIN'), {
        data: buildTemplate('flat-2br'),
        baseVersion: 4,
      }),
    ).resolves.toEqual({ ok: true, version: 5 });
    const swap = firstCallArg<{
      where: unknown;
      data: Record<string, unknown>;
    }>(db.homeLayout.updateMany);
    expect(swap.where).toEqual({
      home_id: 'h1',
      organization_id: 'org1',
      version: 4,
    });
    expect(swap.data).toMatchObject({
      version: { increment: 1 },
      updated_by: 'u1',
    });
    // The event never carries the layout itself.
    const payload = firstCallArg<Record<string, unknown>>(nats.emit, 1);
    expect(payload).not.toHaveProperty('data');
  });

  it('answers 409 with the current version when someone saved first', async () => {
    const { service } = makeService({
      updated: 0,
      layout: { data: {}, version: 7 },
    });
    const err = await service
      .put('h1', user(), { data: buildTemplate('studio'), baseVersion: 5 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'LAYOUT_CONFLICT',
      currentVersion: 7,
    });
  });

  it('answers 409 when creating a layout that already exists', async () => {
    const { service } = makeService({
      createError: { code: 'P2002' },
      layout: { data: {}, version: 2 },
    });
    const err = await service
      .put('h1', user(), { data: buildTemplate('studio'), baseVersion: 0 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      currentVersion: 2,
    });
  });

  it('refuses an invalid document with its errors, and writes nothing', async () => {
    const { service, db, nats } = makeService();
    const err = await service
      .put('h1', user(), {
        data: { ...buildTemplate('studio'), schemaVersion: 9 },
        baseVersion: 0,
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: 'INVALID_LAYOUT',
      errors: [expect.objectContaining({ code: 'UNSUPPORTED_VERSION' })],
    });
    expect(db.homeLayout.create).not.toHaveBeenCalled();
    expect(db.homeLayout.updateMany).not.toHaveBeenCalled();
    expect(nats.emit).not.toHaveBeenCalled();
  });

  it('refuses devices of another home or organization, and writes nothing', async () => {
    const { service, db } = makeService({ devicesFound: 0 });
    const err = await service
      .put('h1', user(), { data: withLight(), baseVersion: 0 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: 'FOREIGN_DEVICE',
    });
    expect(db.device.count).toHaveBeenCalledWith({
      where: { id: { in: [LIGHT] }, home_id: 'h1', organization_id: 'org1' },
    });
    expect(db.homeLayout.create).not.toHaveBeenCalled();
  });

  it('refuses roles below MANAGER (fail closed), and writes nothing', async () => {
    for (const role of ['USER', 'GUEST', 'SUPERUSER', '']) {
      const { service, db } = makeService();
      await expect(
        service.put('h1', user(role), {
          data: buildTemplate('studio'),
          baseVersion: 0,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.homeLayout.create).not.toHaveBeenCalled();
    }
  });

  it('hides the home from non-members (404), and writes nothing', async () => {
    const { service, db } = makeService({ member: false });
    await expect(
      service.put('h1', user(), {
        data: buildTemplate('studio'),
        baseVersion: 0,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.homeLayout.create).not.toHaveBeenCalled();
  });

  it('still saves when the notification fails', async () => {
    const { service, nats } = makeService();
    nats.emit.mockRejectedValue(new Error('NATS down'));
    await expect(
      service.put('h1', user(), {
        data: buildTemplate('studio'),
        baseVersion: 0,
      }),
    ).resolves.toEqual({ ok: true, version: 1 });
  });
});
