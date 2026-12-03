import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, isNavActive } from './navigation';

describe('isNavActive', () => {
  it('matches the dashboard only on the exact root', () => {
    expect(isNavActive('/', '/')).toBe(true);
    expect(isNavActive('/devices', '/')).toBe(false);
  });

  it('matches a section and its sub-pages', () => {
    expect(isNavActive('/devices', '/devices')).toBe(true);
    expect(isNavActive('/devices/', '/devices')).toBe(true);
    expect(isNavActive('/devices/abc', '/devices')).toBe(true);
    expect(isNavActive('/reports/energy', '/reports')).toBe(true);
  });

  it('does not match sibling paths that share a prefix', () => {
    expect(isNavActive('/devices-old', '/devices')).toBe(false);
    expect(isNavActive('/rulesx', '/rules')).toBe(false);
  });
});

describe('NAV_GROUPS', () => {
  it('lists every section exactly once', () => {
    const hrefs = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/',
        '/homes',
        '/devices',
        '/rules',
        '/schedules',
        '/appliance-monitors',
        '/reports',
        '/activity',
        '/access',
        '/settings',
      ]),
    );
  });
});
