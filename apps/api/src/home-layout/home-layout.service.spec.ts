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
    /** The placed devices that belong to the home (default: all). */
    devicesFound?: string[];
    updated?: number;
    createError?: unknown;
    deleted?: number;
    revisions?: {
      version: number;
      source: string;
      created_at: Date;
      created_by: string | null;
      data?: unknown;
    }[];
  } = {},
) {
  const {
    member = true,
    layout = null,
    devicesFound,
    updated = 1,
    createError,
    deleted = 1,
    revisions = [],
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
      findFirst: jest.fn().mockResolvedValue({ id: 'lay1' }),
      create: createError
        ? jest.fn().mockRejectedValue(createError)
        : jest
            .fn()
            .mockResolvedValue({ id: 'lay1', version: 1, updated_at: UPDATED }),
      updateMany: jest.fn().mockResolvedValue({ count: updated }),
      deleteMany: jest.fn().mockResolvedValue({ count: deleted }),
    },
    homeLayoutRevision: {
      create: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue(revisions),
      findFirst: jest.fn().mockResolvedValue(revisions[0] ?? null),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([{ id: 'u1', name: 'Ana' }]),
    },
    device: {
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          (devicesFound ?? where.id.in)
            .filter((id) => where.id.in.includes(id))
            .map((id) => ({ id })),
        ),
      ),
    },
    $transaction: jest.fn(),
  };
  // The interactive transaction's client: its own object, whose calls reach
  // the same fakes, so a test can tell a write made through it from one
  // made outside the transaction.
  const through = <T extends Record<string, jest.Mock>>(model: T) =>
    Object.fromEntries(
      Object.entries(model).map(([k, fn]) => [
        k,
        jest.fn((...args: unknown[]): unknown => fn(...args) as unknown),
      ]),
    ) as unknown as T;
  const tx = {
    homeLayout: through(db.homeLayout),
    homeLayoutRevision: through(db.homeLayoutRevision),
  };
  db.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) =>
    fn(tx),
  );
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const service = new HomeLayoutService(
    db as unknown as DbService,
    nats as unknown as NatsClientService,
  );
  return { service, db, nats, tx };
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
    const { service, db } = makeService({ devicesFound: [] });
    const err = await service
      .put('h1', user(), { data: withLight(), baseVersion: 0 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    // Which ones, so the editor can drop those placements and save again.
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: 'FOREIGN_DEVICE',
      deviceIds: [LIGHT],
    });
    expect(db.device.findMany).toHaveBeenCalledWith({
      where: { id: { in: [LIGHT] }, home_id: 'h1', organization_id: 'org1' },
      select: { id: true },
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

describe('HomeLayoutService.put — revisions', () => {
  it('keeps the first version as a revision, in the same transaction', async () => {
    const { service, db, tx } = makeService();
    const data = withLight();
    await service.put('h1', user(), { data, baseVersion: 0 });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    // Both writes go through the transaction's client, not around it.
    expect(tx.homeLayout.create).toHaveBeenCalledTimes(1);
    expect(tx.homeLayoutRevision.create).toHaveBeenCalledWith({
      data: {
        layout_id: 'lay1',
        home_id: 'h1',
        organization_id: 'org1',
        version: 1,
        data,
        source: 'manual',
        created_by: 'u1',
      },
    });
  });

  it('records the source and keeps only the last 20 versions', async () => {
    const { service, db } = makeService();
    await service.put('h1', user(), {
      data: buildTemplate('studio'),
      baseVersion: 24,
      source: 'template',
    });
    expect(db.homeLayout.findFirst).toHaveBeenCalledWith({
      where: { home_id: 'h1', organization_id: 'org1' },
      select: { id: true },
    });
    const revision = firstCallArg<{ data: Record<string, unknown> }>(
      db.homeLayoutRevision.create,
    );
    expect(revision.data).toMatchObject({ version: 25, source: 'template' });
    expect(db.homeLayoutRevision.deleteMany).toHaveBeenCalledWith({
      where: { layout_id: 'lay1', version: { lte: 5 } },
    });
  });

  it('writes no revision when someone saved first (409)', async () => {
    const { service, db, nats } = makeService({
      updated: 0,
      layout: { data: {}, version: 7 },
    });
    await expect(
      service.put('h1', user(), {
        data: buildTemplate('studio'),
        baseVersion: 5,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.homeLayoutRevision.create).not.toHaveBeenCalled();
    expect(nats.emit).not.toHaveBeenCalled();
  });

  it('refuses an unknown source (fail closed), and writes nothing', async () => {
    const { service, db } = makeService();
    await expect(
      service.put('h1', user(), {
        data: buildTemplate('studio'),
        baseVersion: 0,
        source: 'import' as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe('HomeLayoutService.revisions', () => {
  const at = new Date('2026-12-04T09:00:00Z');

  it('lists the versions to a manager of the home, newest first, with author names', async () => {
    const { service, db } = makeService({
      revisions: [
        { version: 3, source: 'manual', created_at: at, created_by: 'u1' },
        { version: 2, source: 'template', created_at: at, created_by: 'gone' },
        { version: 1, source: 'template', created_at: at, created_by: null },
      ],
    });
    await expect(service.revisions('h1', user('MANAGER'))).resolves.toEqual({
      revisions: [
        { version: 3, source: 'manual', created_at: at, author: 'Ana' },
        { version: 2, source: 'template', created_at: at, author: null },
        { version: 1, source: 'template', created_at: at, author: null },
      ],
    });
    // Scoped to the home and the organization; no layout bodies.
    const query = firstCallArg<{ where: unknown; select: object }>(
      db.homeLayoutRevision.findMany,
    );
    expect(query.where).toEqual({ home_id: 'h1', organization_id: 'org1' });
    expect(query.select).not.toHaveProperty('data');
    // Names only of users of the same organization.
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['u1', 'gone'] }, organization_id: 'org1' },
      select: { id: true, name: true },
    });
  });

  it('keeps the history to managers: only the editor shows it (403)', async () => {
    for (const role of ['USER', 'GUEST', '']) {
      const { service, db } = makeService();
      await expect(service.revisions('h1', user(role))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.revision('h1', user(role), 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.homeLayoutRevision.findMany).not.toHaveBeenCalled();
      expect(db.homeLayoutRevision.findFirst).not.toHaveBeenCalled();
    }
  });

  it('hides the history from non-members (404)', async () => {
    const { service, db } = makeService({ member: false });
    await expect(service.revisions('h1', user())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.homeLayoutRevision.findMany).not.toHaveBeenCalled();
  });

  it('returns one version with its document', async () => {
    const data = buildTemplate('studio');
    const { service, db } = makeService({
      revisions: [
        {
          version: 2,
          source: 'manual',
          created_at: at,
          created_by: 'u1',
          data,
        },
      ],
    });
    await expect(service.revision('h1', user('ADMIN'), 2)).resolves.toEqual({
      data,
      version: 2,
      created_at: at,
    });
    expect(db.homeLayoutRevision.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { home_id: 'h1', organization_id: 'org1', version: 2 },
      }),
    );
  });

  it('answers 404 for a missing version, 400 for a bad one', async () => {
    const { service } = makeService();
    await expect(service.revision('h1', user(), 9)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // Above 2e9 would overflow the int4 column (a 500, not a 400).
    for (const bad of [0, -1, 1.5, Number.NaN, 99_999_999_999]) {
      await expect(service.revision('h1', user(), bad)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('hides a version from non-members (404)', async () => {
    const { service, db } = makeService({ member: false });
    await expect(service.revision('h1', user(), 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.homeLayoutRevision.findFirst).not.toHaveBeenCalled();
  });
});

describe('HomeLayoutService.remove', () => {
  it('deletes the version it was shown, and tells the members', async () => {
    const { service, db, nats } = makeService();
    await expect(service.remove('h1', user(), 4)).resolves.toEqual({
      ok: true,
    });
    expect(db.homeLayout.deleteMany).toHaveBeenCalledWith({
      where: { home_id: 'h1', organization_id: 'org1', version: 4 },
    });
    expect(nats.emit).toHaveBeenCalledWith('home.layout.updated', {
      homeId: 'h1',
      version: 0,
      userIds: ['u1', 'u2'],
    });
  });

  it('answers 409 when the layout changed meanwhile', async () => {
    const { service, nats } = makeService({
      deleted: 0,
      layout: { data: {}, version: 6 },
    });
    const err = await service.remove('h1', user(), 4).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      currentVersion: 6,
    });
    expect(nats.emit).not.toHaveBeenCalled();
  });

  it('refuses roles below MANAGER, non-members and bad versions', async () => {
    for (const role of ['USER', 'GUEST', '']) {
      const { service, db } = makeService();
      await expect(service.remove('h1', user(role), 1)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(db.homeLayout.deleteMany).not.toHaveBeenCalled();
    }
    const outsider = makeService({ member: false });
    await expect(
      outsider.service.remove('h1', user(), 1),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(outsider.db.homeLayout.deleteMany).not.toHaveBeenCalled();
    const { service, db } = makeService();
    for (const bad of [0, -2, 2.5, Number.NaN, 2_000_000_001]) {
      await expect(service.remove('h1', user(), bad)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(db.homeLayout.deleteMany).not.toHaveBeenCalled();
  });
});
