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
