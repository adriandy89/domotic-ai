import { PlatformAdminGuard, isPlatformAdmin } from './platform-admin.guard';

const ID = '7f9c2c4e-1b2a-4c5d-8e6f-001122334455';

describe('isPlatformAdmin', () => {
  it('accepts a listed user id', () => {
    expect(isPlatformAdmin(ID, `other, ${ID} `)).toBe(true);
  });

  it.each([
    ['an unlisted user', 'someone-else', ID],
    ['no allow-list', ID, undefined],
    ['an empty allow-list', ID, ' , '],
    ['no user', undefined, ID],
    ['a partial id', ID.slice(0, 8), ID],
  ])('refuses %s', (_, user, list) => {
    expect(isPlatformAdmin(user, list)).toBe(false);
  });
});

describe('PlatformAdminGuard', () => {
  const ctx = (user: unknown) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;

  it('refuses an organization ADMIN who is not a platform admin', () => {
    const guard = new PlatformAdminGuard({ get: () => ID } as any);
    expect(guard.canActivate(ctx({ id: 'org-admin', role: 'ADMIN' }))).toBe(
      false,
    );
    expect(guard.canActivate(ctx({ id: ID, role: 'ADMIN' }))).toBe(true);
  });
});
