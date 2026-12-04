/**
 * MicrosoftStrategy — passport-oauth2 only hands the token response (with
 * the ID token) to a verify callback of arity 5, and the email it signs in
 * with must be one Microsoft vouches for.
 */
import { MicrosoftStrategy } from './microsoft.strategy';

const idToken = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

function makeStrategy(tenant = 'common') {
  const config = {
    get: (key: string) => (key === 'MICROSOFT_TENANT_ID' ? tenant : 'x'),
  };
  const auth = { validateOAuthUser: jest.fn().mockResolvedValue({ id: 'u1' }) };
  const strategy = new MicrosoftStrategy(config as any, auth as any);
  return { strategy, auth };
}

const profile = {
  id: 'ms-1',
  displayName: 'Ana',
  name: { givenName: 'Ana', familyName: 'P' },
  emails: [{ value: 'victim@gmail.com' }],
};

describe('MicrosoftStrategy', () => {
  it('asks passport for the token response (verify arity 5)', () => {
    const { strategy } = makeStrategy();
    expect((strategy as any)._verify.length).toBe(5);
    expect((strategy as any)._scope).toEqual(
      expect.arrayContaining(['openid', 'email', 'user.read']),
    );
  });

  it('signs in with an email Microsoft vouches for', async () => {
    const { strategy, auth } = makeStrategy();
    await strategy.validate(
      'at',
      'rt',
      {
        id_token: idToken({
          tid: 't1',
          email: 'ana@contoso.com',
          xms_edov: true,
        }),
      },
      profile,
    );
    expect(auth.validateOAuthUser).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'microsoft',
        providerId: 'ms-1',
        email: 'ana@contoso.com',
        emailVerified: true,
      }),
    );
  });

  it('marks a tenant-set mail as unverified in multi-tenant mode', async () => {
    const { strategy, auth } = makeStrategy();
    await strategy.validate('at', 'rt', {}, profile);
    expect(auth.validateOAuthUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'victim@gmail.com',
        emailVerified: false,
      }),
    );
  });
});
