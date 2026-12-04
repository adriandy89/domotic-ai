import { authorMayRun } from './author-scope';

const member = {
  role: 'MANAGER',
  is_active: true,
  expiration_time: null,
  organization: { is_active: true },
  homes: [{ home_id: 'h1' }],
};

describe('authorMayRun', () => {
  it('runs for an active MANAGER or ADMIN member of the home', () => {
    expect(authorMayRun('h1', member)).toBe(true);
    expect(authorMayRun('h1', { ...member, role: 'ADMIN' })).toBe(true);
  });

  it.each([
    ['a disabled author', 'h1', { ...member, is_active: false }],
    [
      'an author of an inactive organization',
      'h1',
      { ...member, organization: { is_active: false } },
    ],
    [
      'an expired author',
      'h1',
      { ...member, expiration_time: new Date('2000-01-01') },
    ],
    [
      'an author removed from the home',
      'h1',
      { ...member, homes: [{ home_id: 'h2' }] },
    ],
    ['an author demoted to USER', 'h1', { ...member, role: 'USER' }],
    ['an author demoted to GUEST', 'h1', { ...member, role: 'GUEST' }],
    ['an author without a role', 'h1', { ...member, role: undefined }],
    ['no author', 'h1', null],
    ['no home', null, member],
  ])('stops for %s', (_, home, author) => {
    expect(authorMayRun(home, author as any)).toBe(false);
  });
});
