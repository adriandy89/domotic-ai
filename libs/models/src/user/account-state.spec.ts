import { isAccountUsable } from './account-state';

const NOW = new Date('2026-12-04T12:00:00Z');
const active = {
  is_active: true,
  expiration_time: null,
  organization: { is_active: true },
};

describe('isAccountUsable', () => {
  it('accepts an active user of an active organization, expiring later or never', () => {
    expect(isAccountUsable(active, NOW)).toBe(true);
    expect(
      isAccountUsable(
        { ...active, expiration_time: new Date('2027-01-01T00:00:00Z') },
        NOW,
      ),
    ).toBe(true);
  });

  it.each([
    ['a disabled user', { ...active, is_active: false }],
    [
      'an inactive organization',
      { ...active, organization: { is_active: false } },
    ],
    ['a user without organization data', { ...active, organization: null }],
    [
      'an expired user',
      { ...active, expiration_time: new Date('2026-12-04T12:00:00Z') },
    ],
    ['no user', null],
  ])('refuses %s', (_, user) => {
    expect(isAccountUsable(user as any, NOW)).toBe(false);
  });
});
