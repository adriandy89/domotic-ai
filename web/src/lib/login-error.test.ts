import { describe, expect, it } from 'vitest';
import { loginErrorKey } from './login-error';

describe('loginErrorKey', () => {
  it('is null without an error', () => {
    expect(loginErrorKey('')).toBeNull();
    expect(loginErrorKey('?next=%2Fdevices')).toBeNull();
  });

  it.each([
    ['inactive', 'inactive'],
    ['email_unverified', 'emailUnverified'],
    ['account_exists', 'accountExists'],
    ['failed', 'failed'],
    ['too_many_attempts', 'tooManyAttempts'],
  ])('explains %s', (reason, key) => {
    expect(loginErrorKey(`?error=${reason}`)).toBe(key);
  });

  it.each([
    'access_denied',
    '<img src=x onerror=alert(1)>',
    'toString',
    '__proto__',
    '',
  ])('falls back to the generic message for %j', (reason) => {
    expect(loginErrorKey(`?error=${encodeURIComponent(reason)}`)).toBe(
      'failed',
    );
  });
});
