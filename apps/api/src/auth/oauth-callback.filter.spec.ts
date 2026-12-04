import { UnauthorizedException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { LoginRejectedError } from './login-policy';
import { OAuthCallbackFilter, loginErrorPath } from './oauth-callback.filter';

describe('loginErrorPath', () => {
  it.each(['inactive', 'email_unverified', 'account_exists'] as const)(
    'explains a refused sign-in (%s)',
    (reason) => {
      expect(loginErrorPath(new LoginRejectedError(reason))).toBe(
        `/login?error=${reason}`,
      );
    },
  );

  it.each([
    ['a state mismatch or cancelled consent', new UnauthorizedException()],
    ['a database error', new Error('connection refused at 10.0.0.5')],
    ['a thrown string', 'boom'],
  ])('says only "failed" for %s', (_, error) => {
    expect(loginErrorPath(error)).toBe('/login?error=failed');
  });

  it('says "too_many_attempts" when the sign-in routes are rate limited', () => {
    expect(loginErrorPath(new ThrottlerException())).toBe(
      '/login?error=too_many_attempts',
    );
  });
});

describe('OAuthCallbackFilter', () => {
  it('redirects the browser to the login page', () => {
    const res = { redirect: jest.fn() };
    const host = {
      switchToHttp: () => ({ getResponse: () => res }),
    };
    new OAuthCallbackFilter().catch(
      new LoginRejectedError('inactive'),
      host as any,
    );
    expect(res.redirect).toHaveBeenCalledWith('/login?error=inactive');
  });
});
