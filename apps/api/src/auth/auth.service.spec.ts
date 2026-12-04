/**
 * AuthService — who may sign in through OAuth, when an identity may join an
 * existing account (never on an unverified email), and the per-request check
 * that a session's user is still allowed in.
 */
import { AuthService } from './auth.service';
import { LoginRejectedError } from './login-policy';

const sessionFields = {
  id: 'u1',
  email: 'ana@example.com',
  name: 'Ana',
  is_org_admin: false,
  organization_id: 'org1',
  is_active: true,
  role: 'MANAGER',
  phone: null,
  attributes: null,
  telegram_chat_id: null,
  channels: [],
  notification_batch_minutes: 5,
  language: 'es',
  created_at: new Date('2026-01-01'),
  updated_at: null,
};

const loginRow = (over: Record<string, unknown> = {}) => ({
  ...sessionFields,
  expiration_time: null,
  organization: { is_active: true },
  oauth_accounts: [{ provider: 'google' }],
  ...over,
});

function makeService({
  linked = null as unknown,
  byId = loginRow() as unknown,
  byEmail = null as unknown,
} = {}) {
  const db = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id?: string } }) =>
        Promise.resolve(where.id ? byId : byEmail),
      ),
      create: jest.fn().mockResolvedValue(sessionFields),
    },
    organization: { create: jest.fn().mockResolvedValue({ id: 'org-new' }) },
  };
  const accounts = {
    findByProvider: jest.fn().mockResolvedValue(linked),
    create: jest.fn().mockResolvedValue({}),
  };
  const service = new AuthService(db as any, accounts as any);
  return { service, db, accounts };
}

const google = (over: Record<string, unknown> = {}) => ({
  provider: 'google' as const,
  providerId: 'g-1',
  email: 'ana@example.com',
  emailVerified: true,
  firstName: 'Ana',
  lastName: '',
  ...over,
});

const rejection = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof LoginRejectedError ? e.reason : e;
  }
  return 'admitted';
};

describe('AuthService.validateOAuthUser', () => {
  it('signs a linked identity in with only the session fields', async () => {
    const { service } = makeService({ linked: { user: sessionFields } });
    await expect(service.validateOAuthUser(google())).resolves.toEqual(
      sessionFields,
    );
  });

  it.each([
    ['a disabled user', { is_active: false }],
    ['an inactive organization', { organization: { is_active: false } }],
    ['an expired user', { expiration_time: new Date('2000-01-01') }],
  ])('refuses %s, even with a linked identity', async (_, over) => {
    const { service } = makeService({
      linked: { user: sessionFields },
      byId: loginRow(over),
    });
    expect(await rejection(service.validateOAuthUser(google()))).toBe(
      'inactive',
    );
  });

  it('links a verified Google email to the existing account', async () => {
    const { service, accounts } = makeService({ byEmail: loginRow() });
    await expect(service.validateOAuthUser(google())).resolves.toEqual(
      sessionFields,
    );
    expect(accounts.create).toHaveBeenCalledWith(
      'google',
      expect.objectContaining({ providerId: 'g-1' }),
      'u1',
    );
  });

  it('never links an existing account by a Microsoft email (nOAuth)', async () => {
    const { service, accounts } = makeService({ byEmail: loginRow() });
    const result = await rejection(
      service.validateOAuthUser(
        google({ provider: 'microsoft', providerId: 'm-1' }),
      ),
    );
    expect(result).toBe('account_exists');
    expect(accounts.create).not.toHaveBeenCalled();
  });

  it('lets a single-tenant Microsoft identity claim an invited user', async () => {
    const { service, accounts } = makeService({
      byEmail: loginRow({ oauth_accounts: [] }),
    });
    await expect(
      service.validateOAuthUser(
        google({ provider: 'microsoft', providerId: 'm-1' }),
      ),
    ).resolves.toEqual(sessionFields);
    expect(accounts.create).toHaveBeenCalledWith(
      'microsoft',
      expect.objectContaining({ providerId: 'm-1' }),
      'u1',
    );
  });

  it('never links by an unverified email', async () => {
    const { service, accounts } = makeService({ byEmail: loginRow() });
    const result = await rejection(
      service.validateOAuthUser(google({ emailVerified: false })),
    );
    expect(result).toBe('email_unverified');
    expect(accounts.create).not.toHaveBeenCalled();
  });

  it('does not tell whether an account exists for an unverified email', async () => {
    // Any Entra tenant admin can set `mail` to someone else's address: the
    // answer must not depend on whether that address has an account here.
    const withAccount = makeService({ byEmail: loginRow() });
    const without = makeService();
    const unverified = google({ provider: 'microsoft', emailVerified: false });
    expect(
      await rejection(withAccount.service.validateOAuthUser(unverified)),
    ).toBe('email_unverified');
    expect(await rejection(without.service.validateOAuthUser(unverified))).toBe(
      'email_unverified',
    );
  });

  it('does not link a disabled account, even by a verified email', async () => {
    const { service, accounts } = makeService({
      byEmail: loginRow({ is_active: false }),
    });
    expect(await rejection(service.validateOAuthUser(google()))).toBe(
      'inactive',
    );
    expect(accounts.create).not.toHaveBeenCalled();
  });

  it.each([
    ['Google', google({ emailVerified: false })],
    ['GitHub', google({ provider: 'github', emailVerified: false })],
    ['Microsoft', google({ provider: 'microsoft', emailVerified: false })],
  ])(
    'never creates an account on an email %s did not verify',
    async (_, identity) => {
      const { service, db, accounts } = makeService();
      expect(await rejection(service.validateOAuthUser(identity))).toBe(
        'email_unverified',
      );
      expect(db.organization.create).not.toHaveBeenCalled();
      expect(db.user.create).not.toHaveBeenCalled();
      expect(accounts.create).not.toHaveBeenCalled();
    },
  );

  it('still signs in an identity linked before, even without a verified email', async () => {
    const { service } = makeService({ linked: { user: sessionFields } });
    await expect(
      service.validateOAuthUser(
        google({ provider: 'microsoft', emailVerified: false }),
      ),
    ).resolves.toEqual(sessionFields);
  });

  it('creates an organization and an admin for a new email', async () => {
    const { service, db, accounts } = makeService();
    await expect(service.validateOAuthUser(google())).resolves.toEqual(
      sessionFields,
    );
    expect(db.organization.create).toHaveBeenCalled();
    expect(db.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: 'ADMIN', is_active: true }),
      }),
    );
    expect(accounts.create).toHaveBeenCalled();
  });
});

describe('AuthService.sessionAccess', () => {
  afterEach(() => jest.useRealTimers());

  it("returns the user's current role and organization from the database", async () => {
    const { service } = makeService({ byId: loginRow({ role: 'USER' }) });
    await expect(service.sessionAccess('u1')).resolves.toEqual({
      role: 'USER',
      organization_id: 'org1',
      is_org_admin: false,
      is_active: true,
    });
  });

  it.each([
    ['a deleted user', null],
    ['a disabled user', loginRow({ is_active: false })],
    [
      'an inactive organization',
      loginRow({ organization: { is_active: false } }),
    ],
  ])('ends the session of %s', async (_, row) => {
    const { service } = makeService({ byId: row });
    await expect(service.sessionAccess('u1')).resolves.toBeNull();
  });

  it('caches the answer briefly', async () => {
    jest.useFakeTimers();
    const { service, db } = makeService();
    await service.sessionAccess('u1');
    await service.sessionAccess('u1');
    expect(db.user.findUnique).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(16_000);
    await service.sessionAccess('u1');
    expect(db.user.findUnique).toHaveBeenCalledTimes(2);
  });
});

describe('AuthService sign-in after re-enabling', () => {
  it('drops a cached "no access" when the user signs in again', async () => {
    const { service, db } = makeService({
      byId: loginRow({ is_active: false }),
      linked: { user: sessionFields },
    });
    await expect(service.sessionAccess('u1')).resolves.toBeNull();

    // Re-enabled by an admin, then signs in within the cache window.
    db.user.findUnique.mockImplementation(() => Promise.resolve(loginRow()));
    await service.validateOAuthUser(google());
    await expect(service.sessionAccess('u1')).resolves.toMatchObject({
      role: 'MANAGER',
    });
  });
});
