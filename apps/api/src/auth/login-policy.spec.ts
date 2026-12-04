import {
  canLinkByEmail,
  loginBlockedReason,
  microsoftEmail,
  microsoftEmailTrusted,
} from './login-policy';

const NOW = new Date('2026-12-04T12:00:00Z');

describe('loginBlockedReason', () => {
  const active = {
    is_active: true,
    expiration_time: null,
    organization: { is_active: true },
  };

  it('lets an active user of an active organization in', () => {
    expect(loginBlockedReason(active, NOW)).toBeNull();
    expect(
      loginBlockedReason(
        { ...active, expiration_time: new Date('2027-01-01T00:00:00Z') },
        NOW,
      ),
    ).toBeNull();
  });

  it.each([
    ['a disabled user', { ...active, is_active: false }],
    [
      'an expired user',
      { ...active, expiration_time: new Date('2026-12-04T11:59:59Z') },
    ],
    [
      'an inactive organization',
      { ...active, organization: { is_active: false } },
    ],
    ['a user without organization data', { ...active, organization: null }],
  ])('blocks %s', (_, user) => {
    expect(loginBlockedReason(user, NOW)).toBe('inactive');
  });
});

describe('canLinkByEmail', () => {
  it('links a provider-verified Google or GitHub email to an invited user', () => {
    expect(
      canLinkByEmail({ provider: 'google', emailVerified: true }, []),
    ).toBeNull();
    expect(
      canLinkByEmail({ provider: 'github', emailVerified: true }, []),
    ).toBeNull();
  });

  it('links a verified email to a user who already signs in with Google or GitHub', () => {
    expect(
      canLinkByEmail({ provider: 'github', emailVerified: true }, ['google']),
    ).toBeNull();
    expect(
      canLinkByEmail({ provider: 'google', emailVerified: true }, [
        'microsoft',
        'github',
      ]),
    ).toBeNull();
  });

  it('never links by an email the provider did not verify', () => {
    expect(
      canLinkByEmail({ provider: 'google', emailVerified: false }, []),
    ).toBe('email_unverified');
    expect(
      canLinkByEmail({ provider: 'github', emailVerified: false }, ['google']),
    ).toBe('email_unverified');
  });

  it('never links a Microsoft identity by an untrusted email (multi-tenant, nOAuth)', () => {
    expect(
      canLinkByEmail({ provider: 'microsoft', emailVerified: false }, []),
    ).toBe('account_exists');
  });

  it('lets a trusted (single-tenant) Microsoft email claim only an invited user', () => {
    expect(
      canLinkByEmail({ provider: 'microsoft', emailVerified: true }, []),
    ).toBeNull();
    expect(
      canLinkByEmail({ provider: 'microsoft', emailVerified: true }, [
        'google',
      ]),
    ).toBe('account_exists');
    expect(
      canLinkByEmail({ provider: 'microsoft', emailVerified: true }, [
        'microsoft',
      ]),
    ).toBe('account_exists');
  });

  it('does not hand an account created through Microsoft only to a new identity', () => {
    // Its email may never have been verified: it could be squatting it.
    expect(
      canLinkByEmail({ provider: 'google', emailVerified: true }, [
        'microsoft',
      ]),
    ).toBe('account_exists');
  });
});

describe('microsoftEmailTrusted', () => {
  it.each(['common', 'organizations', 'consumers', 'Common', '', undefined])(
    'does not trust the mail of a multi-tenant sign-in (%p)',
    (tenant) => {
      expect(microsoftEmailTrusted(tenant)).toBe(false);
    },
  );

  it.each(['contoso.onmicrosoft.com', '72f988bf-86f1-41af-91ab-2d7cd011db47'])(
    'trusts the mail when sign-in is limited to one tenant (%s)',
    (tenant) => {
      expect(microsoftEmailTrusted(tenant)).toBe(true);
    },
  );
});

describe('microsoftEmail', () => {
  const PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';
  const idToken = (payload: Record<string, unknown>) =>
    `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
  const profile = {
    emails: [{ value: 'graph-mail@contoso.com' }],
    userPrincipalName: 'ana@contoso.onmicrosoft.com',
  };

  it('trusts the email of a personal Microsoft account', () => {
    expect(
      microsoftEmail(
        idToken({ tid: PERSONAL_TENANT, email: 'ana@outlook.com' }),
        profile,
        false,
      ),
    ).toEqual({ email: 'ana@outlook.com', emailVerified: true });
  });

  it('trusts a work email whose domain owner Microsoft verified (xms_edov)', () => {
    expect(
      microsoftEmail(
        idToken({ tid: 't1', email: 'ana@contoso.com', xms_edov: true }),
        profile,
        false,
      ),
    ).toEqual({ email: 'ana@contoso.com', emailVerified: true });
  });

  it.each([
    [
      'xms_edov false',
      { tid: 't1', email: 'victim@gmail.com', xms_edov: false },
    ],
    ['no xms_edov', { tid: 't1', email: 'victim@gmail.com' }],
    [
      'xms_edov as a string',
      { tid: 't1', email: 'v@gmail.com', xms_edov: 'true' },
    ],
    ['a personal tenant without email', { tid: PERSONAL_TENANT }],
  ])('does not trust a work email with %s (nOAuth)', (_, payload) => {
    expect(microsoftEmail(idToken(payload), profile, false)).toEqual({
      email: 'graph-mail@contoso.com',
      emailVerified: false,
    });
  });

  it.each([
    undefined,
    '',
    'not-a-jwt',
    'a.%%%.c',
    `a.${Buffer.from('[1]').toString('base64url')}.c`,
  ])(
    'falls back to the Graph mail, unverified, on a missing or broken id_token (%p)',
    (token) => {
      expect(microsoftEmail(token, profile, false)).toEqual({
        email: 'graph-mail@contoso.com',
        emailVerified: false,
      });
    },
  );

  it('uses the UPN when Graph has no mail', () => {
    expect(
      microsoftEmail(
        undefined,
        { userPrincipalName: 'ana@contoso.com' },
        false,
      ),
    ).toEqual({ email: 'ana@contoso.com', emailVerified: false });
  });

  it('trusts the mail when sign-in is limited to one tenant', () => {
    expect(microsoftEmail(undefined, profile, true)).toEqual({
      email: 'graph-mail@contoso.com',
      emailVerified: true,
    });
  });
});
