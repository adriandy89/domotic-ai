import {
  AutomationScopeError,
  assertAutomationScope,
  manageableDeviceWhere,
  manageableHomeWhere,
  memberDeviceWhere,
} from './scopes';

describe('memberDeviceWhere', () => {
  it('scopes devices to the organization and the homes the user belongs to', () => {
    expect(memberDeviceWhere('org1', 'u1')).toEqual({
      organization_id: 'org1',
      home: { users: { some: { user_id: 'u1' } } },
    });
  });

  it.each([
    ['', 'u1'],
    ['org1', ''],
    [undefined, 'u1'],
    ['org1', undefined],
  ])('fails closed without an organization or user (%j, %j)', (org, user) => {
    expect(() =>
      memberDeviceWhere(org as unknown as string, user as unknown as string),
    ).toThrow();
  });
});

describe('manageableHomeWhere / manageableDeviceWhere', () => {
  const as = (role: string) => ({ id: 'u1', role, organization_id: 'org1' });

  it('lets an ADMIN manage the whole organization', () => {
    expect(manageableHomeWhere(as('ADMIN'))).toEqual({
      organization_id: 'org1',
    });
    expect(manageableDeviceWhere(as('ADMIN'))).toEqual({
      organization_id: 'org1',
    });
  });

  it.each(['MANAGER', 'USER', 'GUEST', 'unknown'])(
    'limits a %s to the homes they belong to',
    (role) => {
      expect(manageableHomeWhere(as(role))).toEqual({
        organization_id: 'org1',
        users: { some: { user_id: 'u1' } },
      });
      expect(manageableDeviceWhere(as(role))).toEqual(
        memberDeviceWhere('org1', 'u1'),
      );
    },
  );

  it('fails closed without an organization or user', () => {
    for (const user of [
      { id: 'u1', role: 'ADMIN', organization_id: '' },
      { id: '', role: 'MANAGER', organization_id: 'org1' },
      undefined,
    ]) {
      expect(() => manageableHomeWhere(user as any)).toThrow();
      expect(() => manageableDeviceWhere(user as any)).toThrow();
    }
  });
});

describe('assertAutomationScope', () => {
  const scope = {
    organizationId: 'org1',
    userId: 'u1',
    homeId: 'h1',
    deviceIds: ['d1', 'd2', 'd1', null, undefined, ''],
  };

  function makeDb({ member = true, devices = 2 } = {}) {
    return {
      userHome: {
        findFirst: jest
          .fn()
          .mockResolvedValue(member ? { home_id: 'h1' } : null),
      },
      device: { count: jest.fn().mockResolvedValue(devices) },
    };
  }

  it('accepts a home the user belongs to and devices of that home', async () => {
    const db = makeDb();
    await expect(assertAutomationScope(db, scope)).resolves.toBeUndefined();
    expect(db.userHome.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user_id: 'u1',
          home_id: 'h1',
          home: { organization_id: 'org1' },
        },
      }),
    );
    // Distinct ids, blanks dropped, all in the same home and organization.
    expect(db.device.count).toHaveBeenCalledWith({
      where: {
        id: { in: ['d1', 'd2'] },
        home_id: 'h1',
        organization_id: 'org1',
      },
    });
  });

  it('refuses a home the user does not belong to (or of another organization)', async () => {
    const db = makeDb({ member: false });
    await expect(assertAutomationScope(db, scope)).rejects.toThrow(
      AutomationScopeError,
    );
    expect(db.device.count).not.toHaveBeenCalled();
  });

  it('refuses a device outside the home', async () => {
    const db = makeDb({ devices: 1 });
    await expect(assertAutomationScope(db, scope)).rejects.toThrow(
      AutomationScopeError,
    );
  });

  it('needs no device query without devices', async () => {
    const db = makeDb();
    await assertAutomationScope(db, { ...scope, deviceIds: [null] });
    expect(db.device.count).not.toHaveBeenCalled();
  });

  it.each([
    ['organization', { organizationId: '' }],
    ['user', { userId: '' }],
    ['home', { homeId: undefined }],
  ])('fails closed without a %s', async (_, over) => {
    const db = makeDb();
    await expect(
      assertAutomationScope(db, { ...scope, ...over } as any),
    ).rejects.toThrow(AutomationScopeError);
    expect(db.userHome.findFirst).not.toHaveBeenCalled();
  });
});
