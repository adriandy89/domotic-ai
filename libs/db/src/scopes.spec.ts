import { memberDeviceWhere } from './scopes';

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
