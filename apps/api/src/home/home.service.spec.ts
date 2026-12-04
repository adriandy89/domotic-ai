/**
 * HomeService — a home's broker passwords and edge token give direct access
 * to its devices: only an ADMIN or a member of the home receives them.
 */
import { encrypt } from '../utils';
import { HomeService } from './home.service';

const row = (member: boolean) => ({
  id: 'h1',
  unique_id: 'home-1',
  name: 'Casa',
  mqtt_username: 'home-1',
  mqtt_password: encrypt('mqtt-secret'),
  mcp_username: 'home-1-mcp',
  mcp_password: encrypt('mcp-secret'),
  users: member ? [{ user_id: 'u1' }] : [],
});

function makeService(member: boolean) {
  const db = {
    home: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([row(member)]),
      findUnique: jest.fn().mockResolvedValue(row(member)),
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const config = { get: () => 'master-secret' };
  const service = new HomeService(
    db as any,
    config as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, db };
}

const viewer = (role: string) => ({ id: 'u1', role, organization_id: 'org1' });
const page = { page: 1, take: 10 } as any;

describe('HomeService secrets', () => {
  it('gives a member their home passwords', async () => {
    const { service } = makeService(true);
    const { data } = await service.findAll(page, viewer('MANAGER'));
    expect(data[0]).toMatchObject({
      mqtt_password: 'mqtt-secret',
      mcp_password: 'mcp-secret',
    });
    expect(data[0]).not.toHaveProperty('users');
  });

  it('hides them from a MANAGER who is not a member', async () => {
    const { service } = makeService(false);
    const { data } = await service.findAll(page, viewer('MANAGER'));
    expect(data[0]).toMatchObject({
      mqtt_username: 'home-1',
      mqtt_password: null,
      mcp_password: null,
    });
    await expect(
      service.findOne('h1', viewer('MANAGER')),
    ).resolves.toMatchObject({ mqtt_password: null, mcp_password: null });
  });

  it('gives them to an ADMIN', async () => {
    const { service } = makeService(false);
    await expect(service.findOne('h1', viewer('ADMIN'))).resolves.toMatchObject(
      { mqtt_password: 'mqtt-secret' },
    );
  });

  it('asks membership for the edge token unless ADMIN', async () => {
    const { service, db } = makeService(true);
    await service.getEdgeToken('home-1', viewer('MANAGER'));
    expect(db.home.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          unique_id: 'home-1',
          organization_id: 'org1',
          users: { some: { user_id: 'u1' } },
        },
      }),
    );
    await service.getEdgeToken('home-1', viewer('ADMIN'));
    expect(db.home.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { unique_id: 'home-1', organization_id: 'org1' },
      }),
    );
  });
});

describe('HomeService.linksUsersHomes', () => {
  it('republishes the offline bundle of every home whose members changed', async () => {
    const db = {
      home: { count: jest.fn().mockResolvedValue(2) },
      user: { count: jest.fn().mockResolvedValue(1) },
      userHome: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const edgeSync = { notifyByHomeId: jest.fn().mockResolvedValue(undefined) };
    const service = new HomeService(
      db as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      edgeSync as any,
    );

    await service.linksUsersHomes(
      { uuids: ['h1', 'h2'], toUpdate: ['u2'], toDelete: [] } as any,
      'org1',
    );

    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('h1');
    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('h2');
  });
});

describe('HomeService management scope', () => {
  const makeScoped = (found: number) => {
    const db = {
      home: {
        count: jest.fn().mockResolvedValue(found),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({ id: 'h1' }),
      },
    };
    const service = new HomeService(
      db as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, db };
  };
  const manager = { id: 'u1', role: 'MANAGER', organization_id: 'org1' };
  const inHomes = {
    organization_id: 'org1',
    users: { some: { user_id: 'u1' } },
  };

  it.each(['disableMany', 'enableMany'] as const)(
    '%s: a MANAGER only reaches the homes they belong to',
    async (method) => {
      const { service, db } = makeScoped(1);
      await service[method](['h1'], manager);
      expect(db.home.count).toHaveBeenCalledWith({
        where: { id: { in: ['h1'] }, ...inHomes },
      });
      expect(db.home.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ['h1'] }, ...inHomes } }),
      );
    },
  );

  it('refuses a home the MANAGER is not in, changing nothing', async () => {
    const { service, db } = makeScoped(0);
    await expect(service.disableMany(['h-other'], manager)).rejects.toThrow();
    await expect(
      service.updateAttributes('h-other', { attributes: {} }, manager),
    ).rejects.toThrow();
    expect(db.home.updateMany).not.toHaveBeenCalled();
    expect(db.home.update).not.toHaveBeenCalled();
  });

  it('lets an ADMIN manage every home of the organization', async () => {
    const { service, db } = makeScoped(1);
    await service.updateAttributes(
      'h1',
      { attributes: { a: 1 } },
      { id: 'u9', role: 'ADMIN', organization_id: 'org1' },
    );
    expect(db.home.count).toHaveBeenCalledWith({
      where: { id: { in: ['h1'] }, organization_id: 'org1' },
    });
    expect(db.home.update).toHaveBeenCalled();
  });
});
