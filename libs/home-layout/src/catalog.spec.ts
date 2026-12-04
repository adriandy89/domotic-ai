import { CATALOG, CATALOG_IDS, PART_ROLES, isCatalogId } from './catalog';
import { ROOM_KINDS } from './types';

const EPS = 1e-9;

describe('catalog', () => {
  it('has one entry per id, and only those', () => {
    expect(Object.keys(CATALOG).sort()).toEqual([...CATALOG_IDS].sort());
    expect(new Set(CATALOG_IDS).size).toBe(CATALOG_IDS.length);
  });

  it.each(CATALOG_IDS.map((id) => [id]))('%s is well formed', (id) => {
    const e = CATALOG[id];
    expect(id).toMatch(/^[a-z0-9-]+$/);
    expect(e.w).toBeGreaterThan(0);
    expect(e.d).toBeGreaterThan(0);
    expect(e.h).toBeGreaterThan(0);
    expect(e.clearanceFront).toBeGreaterThanOrEqual(0);
    expect(e.roomKinds.length).toBeGreaterThan(0);
    for (const kind of e.roomKinds) expect(ROOM_KINDS).toContain(kind);
    expect(e.parts.length).toBeGreaterThan(0);
    for (const p of e.parts) {
      expect(PART_ROLES).toContain(p.role);
      expect(p.w).toBeGreaterThan(0);
      expect(p.d).toBeGreaterThan(0);
      expect(p.h).toBeGreaterThan(0);
      // Every part fits in the entry's footprint and height.
      expect(Math.abs(p.x) + p.w / 2).toBeLessThanOrEqual(e.w / 2 + EPS);
      expect(Math.abs(p.z) + p.d / 2).toBeLessThanOrEqual(e.d / 2 + EPS);
      expect(p.y - p.h / 2).toBeGreaterThanOrEqual(-EPS);
      expect(p.y + p.h / 2).toBeLessThanOrEqual(e.h + EPS);
    }
  });

  it('is the full catalog: 30+ pieces, 2+ for every furnished room kind', () => {
    expect(CATALOG_IDS.length).toBeGreaterThanOrEqual(30);
    for (const kind of ROOM_KINDS) {
      if (kind === 'other' || kind === 'storage') continue;
      const pieces = CATALOG_IDS.filter((id) =>
        CATALOG[id].roomKinds.includes(kind),
      );
      expect([kind, pieces.length >= 2]).toEqual([kind, true]);
    }
  });

  it('knows its ids and nothing else (fail closed)', () => {
    expect(isCatalogId('sofa-3')).toBe(true);
    expect(isCatalogId('xyz')).toBe(false);
    expect(isCatalogId('toString')).toBe(false);
    expect(isCatalogId('__proto__')).toBe(false);
    expect(isCatalogId(42)).toBe(false);
    expect(isCatalogId(undefined)).toBe(false);
  });
});
