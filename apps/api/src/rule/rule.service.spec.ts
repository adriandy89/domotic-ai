import { InternalServerErrorException } from '@nestjs/common';
import { AutomationScopeError } from '@app/db';
import { RuleService } from './rule.service';

type AnyMock = jest.Mock;

// home-1 (the user's) holds tv1 and door1; door-b is in another home.
const HOME_DEVICES = ['tv1', 'door1'];

function makeService({ member = true } = {}) {
  const db = {
    rule: {
      create: jest.fn() as AnyMock,
      update: jest.fn().mockResolvedValue({ id: 'r1', home_id: 'home-1' }) as AnyMock,
      findUnique: jest.fn().mockResolvedValue({ home_id: 'home-1' }) as AnyMock,
    },
    userHome: {
      findFirst: jest.fn().mockResolvedValue(member ? { home_id: 'home-1' } : null) as AnyMock,
    },
    device: {
      count: jest.fn(({ where }: any) =>
        Promise.resolve(
          where.home_id === 'home-1'
            ? where.id.in.filter((id: string) => HOME_DEVICES.includes(id)).length
            : 0,
        ),
      ) as AnyMock,
    },
  };
  const edgeSync = { notifyByHomeId: jest.fn().mockResolvedValue(undefined) as AnyMock };
  const service = new RuleService(db as any, edgeSync as any);
  return { service, db, edgeSync };
}

const dto = {
  name: 'Power on TV',
  home_id: 'home-1',
  conditions: [],
  results: [
    { device_id: 'tv1', attribute: 'power', data: { value: 'ON' }, type: 'COMMAND' },
  ],
} as any;

describe('RuleService.createRule', () => {
  it('returns the created rule and triggers an edge bundle sync', async () => {
    const { service, db, edgeSync } = makeService();
    db.rule.create.mockResolvedValue({ id: 'r1', home_id: 'home-1' });

    const result = await service.createRule(dto, 'user-1', 'org-1');

    expect(result).toEqual({ id: 'r1', home_id: 'home-1' });
    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('home-1');
  });

  it('propagates DB failures instead of silently returning undefined', async () => {
    const { service, db, edgeSync } = makeService();
    db.rule.create.mockRejectedValue(new Error('DB down'));

    await expect(service.createRule(dto, 'user-1', 'org-1')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(edgeSync.notifyByHomeId).not.toHaveBeenCalled();
  });

  it('sanitizes empty-string result device_id to null (NOTIFICATION results)', async () => {
    const { service, db } = makeService();
    db.rule.create.mockResolvedValue({ id: 'r2', home_id: 'home-1' });

    await service.createRule(
      {
        ...dto,
        results: [{ device_id: '', attribute: null, data: {}, type: 'NOTIFICATION' }],
      },
      'user-1',
      'org-1',
    );

    const created = db.rule.create.mock.calls[0][0];
    expect(created.data.results.createMany.data[0].device_id).toBeNull();
  });
});

describe('RuleService scope (home membership, devices of that home)', () => {
  it('refuses a home the user does not belong to', async () => {
    const { service, db, edgeSync } = makeService({ member: false });

    await expect(service.createRule(dto, 'user-1', 'org-1')).rejects.toBeInstanceOf(
      AutomationScopeError,
    );
    expect(db.userHome.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { user_id: 'user-1', home_id: 'home-1', home: { organization_id: 'org-1' } },
      }),
    );
    expect(db.rule.create).not.toHaveBeenCalled();
    expect(edgeSync.notifyByHomeId).not.toHaveBeenCalled();
  });

  it.each([
    ['a result', { results: [{ device_id: 'door-b', attribute: 'state', data: { value: 'UNLOCK' }, type: 'COMMAND' }] }],
    ['a condition', { conditions: [{ device_id: 'door-b', attribute: 'contact', operation: 'EQ', data: { value: false } }] }],
  ])('refuses %s on a device of another home', async (_, over) => {
    const { service, db } = makeService();

    await expect(
      service.createRule({ ...dto, ...over } as any, 'user-1', 'org-1'),
    ).rejects.toBeInstanceOf(AutomationScopeError);
    expect(db.rule.create).not.toHaveBeenCalled();
  });

  it('checks an update against the rule home when the body names none', async () => {
    const { service, db } = makeService();

    await expect(
      service.updateRule('r1', { results: [{ device_id: 'door-b', attribute: 'state', data: {}, type: 'COMMAND' }] } as any, 'user-1', 'org-1'),
    ).rejects.toBeInstanceOf(AutomationScopeError);
    expect(db.rule.findUnique).toHaveBeenCalledWith({ where: { id: 'r1' }, select: { home_id: true } });
    expect(db.rule.update).not.toHaveBeenCalled();

    await service.updateRule('r1', { home_id: 'home-1', results: dto.results } as any, 'user-1', 'org-1');
    expect(db.rule.update).toHaveBeenCalled();
  });
});
