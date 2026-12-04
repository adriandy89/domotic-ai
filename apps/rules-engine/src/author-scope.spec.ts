import { authorMayRun } from './author-scope';

const member = { is_active: true, homes: [{ home_id: 'h1' }] };

describe('authorMayRun', () => {
  it('runs for an active member of the home', () => {
    expect(authorMayRun('h1', member)).toBe(true);
  });

  it.each([
    ['a disabled author', 'h1', { ...member, is_active: false }],
    [
      'an author removed from the home',
      'h1',
      { ...member, homes: [{ home_id: 'h2' }] },
    ],
    ['no author', 'h1', null],
    ['no home', null, member],
  ])('stops for %s', (_, home, author) => {
    expect(authorMayRun(home, author as any)).toBe(false);
  });
});
