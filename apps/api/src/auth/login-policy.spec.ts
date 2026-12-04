import {
  canLinkByEmail,
  loginBlockedReason,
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
