import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/en';
import es from '../../i18n/locales/es';
import fr from '../../i18n/locales/fr';
import { CATALOG, CATALOG_IDS } from '../../vendor/home-layout';
import { catalogFor, catalogKinds } from './catalog-groups';

describe('catalogKinds', () => {
  it('lists the room kinds that have furniture, in the usual order', () => {
    const kinds = catalogKinds();
    expect(kinds[0]).toBe('living');
    expect(kinds).toContain('bedroom');
    expect(kinds).not.toContain('other');
    for (const k of kinds) expect(catalogFor(k).length).toBeGreaterThan(0);
  });
});

describe('catalogFor', () => {
  it('gives everything for "all"', () => {
    expect(new Set(catalogFor('all'))).toEqual(new Set(CATALOG_IDS));
  });

  it('gives the pieces that go in a kind of room', () => {
    const bathroom = catalogFor('bathroom');
    expect(bathroom).toContain('toilet');
    expect(bathroom).not.toContain('bed-double');
    for (const id of bathroom)
      expect(CATALOG[id].roomKinds).toContain('bathroom');
  });

  it('falls back to everything for a kind with no furniture of its own', () => {
    expect(new Set(catalogFor('other'))).toEqual(new Set(CATALOG_IDS));
  });
});

describe('catalog names', () => {
  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
  ])('every piece has a name in %s', (_lang, ns) => {
    const names = ns.home3d.catalog as Record<string, string>;
    for (const id of CATALOG_IDS) expect(names[id], id).toBeTruthy();
  });
});
