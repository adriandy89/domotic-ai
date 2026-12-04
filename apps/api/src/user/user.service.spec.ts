/**
 * UserService AI config — the provider key is stored server-side and only
 * ever leaves masked; an empty or masked key on save keeps the stored one.
 */
import { UserService } from './user.service';

const KEY = 'sk-live-0123456789abcdef';

function makeService() {
  const db = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({
        attributes: {
          other: 1,
          ai: { enabled: true, provider: 'openai', apiKey: KEY },
        },
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    user: {
      count: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.length),
      ),
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'u2', is_org_admin: false }]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'u2',
        is_active: true,
        is_org_admin: false,
        role: 'MANAGER',
        homes: [{ home_id: 'h1' }],
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({ id: 'u2' }),
      delete: jest.fn().mockResolvedValue({ id: 'u2' }),
    },
    home: {
      count: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.length),
      ),
      findMany: jest.fn().mockResolvedValue([{ unique_id: 'home-a' }]),
    },
    userHome: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const service = new UserService(db as any, {} as any, nats as any);
  return { service, db, nats };
}

const savedAi = (db: ReturnType<typeof makeService>['db']) =>
  db.organization.update.mock.calls[0][0].data.attributes.ai;

describe('UserService AI config', () => {
  it('returns the provider key masked', async () => {
    const { service } = makeService();
    const { ai } = await service.findAiConfig('org1');
    expect(ai).toMatchObject({ provider: 'openai', apiKey: '••••cdef' });
    expect(JSON.stringify(ai)).not.toContain(KEY);
  });

  it.each([
    ['no key', undefined],
    ['the masked key', '••••cdef'],
  ])('keeps the stored key when the client sends %s', async (_, apiKey) => {
    const { service, db } = makeService();
    await service.updateAiConfig(
      { enabled: true, provider: 'openai', apiKey } as any,
      'org1',
    );
    expect(savedAi(db).apiKey).toBe(KEY);
  });

  it('stores a new key', async () => {
    const { service, db } = makeService();
    await service.updateAiConfig(
      { enabled: true, provider: 'openai', apiKey: 'sk-new-key-9999' } as any,
      'org1',
    );
    expect(savedAi(db).apiKey).toBe('sk-new-key-9999');
  });
});

describe('UserService edge bundle on access changes', () => {
  const admin = { id: 'u1', organization_id: 'org1' } as any;
  const republished = (nats: ReturnType<typeof makeService>['nats']) =>
    nats.emit.mock.calls.filter(
      ([pattern]) => pattern === 'edge.bundle.publish',
    );

  it('republishes the homes of disabled users, only edge homes of the org', async () => {
    const { service, db, nats } = makeService();
    await service.disableMany(['u2'], admin);
    expect(db.home.findMany).toHaveBeenCalledWith({
      where: {
        organization_id: 'org1',
        users: { some: { user_id: { in: ['u2'] } } },
        edge_enabled: true,
      },
      select: { unique_id: true },
    });
    expect(republished(nats)).toEqual([
      ['edge.bundle.publish', { homeUniqueId: 'home-a' }],
    ]);
  });

  it('republishes when users are re-enabled', async () => {
    const { service, nats } = makeService();
    await service.enableMany(['u2'], 'org1');
    expect(republished(nats)).toHaveLength(1);
  });

  it('republishes the homes linked or unlinked', async () => {
    const { service, db, nats } = makeService();
    await service.linksHomesUsers(
      { uuids: ['u2'], toUpdate: ['h1'], toDelete: ['h2'] } as any,
      'org1',
    );
    expect(db.home.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organization_id: 'org1',
          id: { in: ['h1', 'h2'] },
          edge_enabled: true,
        },
      }),
    );
    expect(republished(nats)).toHaveLength(1);
  });

  it('republishes the homes of a user deactivated by update, not on other edits', async () => {
    const { service, nats } = makeService();
    await service.update('u2', { name: 'Ana' } as any, admin);
    expect(republished(nats)).toHaveLength(0);
    await service.update('u2', { is_active: false } as any, admin);
    expect(republished(nats)).toHaveLength(1);
  });

  it('republishes the homes of a demoted user (their automations pause)', async () => {
    const { service, nats } = makeService();
    await service.update('u2', { role: 'USER' } as any, admin);
    expect(republished(nats)).toHaveLength(1);
  });

  it('does not republish when the role sent is the current one', async () => {
    const { service, nats } = makeService();
    await service.update('u2', { role: 'MANAGER' } as any, admin);
    expect(republished(nats)).toHaveLength(0);
  });

  it('republishes the homes of a deleted user (their automations are gone)', async () => {
    const { service, nats } = makeService();
    await service.delete('u2', admin);
    expect(republished(nats)).toHaveLength(1);
  });

  it('does not fail the change when the republish fails', async () => {
    const { service, db } = makeService();
    db.home.findMany.mockRejectedValue(new Error('db down'));
    await expect(service.disableMany(['u2'], admin)).resolves.toEqual({
      ok: true,
    });
  });
});
