import { pointInPolygon, polygonArea } from './geometry';
import { TEMPLATE_IDS, buildTemplate } from './templates';
import type { Vec2 } from './types';
import { validateLayout } from './validate';

const EXPECTED_AREA: Record<string, number> = {
  studio: 40,
  'flat-2br': 75,
  'house-3br': 110,
};

describe('templates', () => {
  it.each(TEMPLATE_IDS.map((id) => [id]))('%s is a valid home', (id) => {
    const doc = buildTemplate(id);
    const r = validateLayout(doc);
    expect(r.ok ? [] : r.errors).toEqual([]);
    // Furniture was placed with care: no overlap warnings either.
    expect(r.warnings).toEqual([]);
  });

  it.each(TEMPLATE_IDS.map((id) => [id]))('%s has the expected size', (id) => {
    const total = buildTemplate(id).rooms.reduce(
      (sum, r) => sum + polygonArea(r.polygon),
      0,
    );
    expect(total).toBeGreaterThanOrEqual(EXPECTED_AREA[id] * 0.85);
    expect(total).toBeLessThanOrEqual(EXPECTED_AREA[id] * 1.15);
  });

  it.each(TEMPLATE_IDS.map((id) => [id]))(
    'every room of %s has a door',
    (id) => {
      const doc = buildTemplate(id);
      for (const room of doc.rooms) {
        const doorMids: Vec2[] = doc.walls
          .filter((w) => w.levelId === room.levelId)
          .flatMap((w) => {
            const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
            const ux = (w.b[0] - w.a[0]) / len;
            const uz = (w.b[1] - w.a[1]) / len;
            return w.openings
              .filter((o) => o.kind === 'door' || o.kind === 'gap')
              .map((o): Vec2 => {
                const t = o.offset + o.width / 2;
                return [w.a[0] + ux * t, w.a[1] + uz * t];
              });
          });
        expect({
          room: room.id,
          hasDoor: doorMids.some((p) => pointInPolygon(p, room.polygon)),
        }).toEqual({ room: room.id, hasDoor: true });
      }
    },
  );

  it('builds the same home every time', () => {
    expect(buildTemplate('flat-2br')).toEqual(buildTemplate('flat-2br'));
  });

  it('names rooms and levels with the labels it is given', () => {
    const doc = buildTemplate('house-3br', {
      room: (kind, n) => `${kind.toUpperCase()}${n > 1 ? ` ${n}` : ''}`,
      level: (i) => `L${i}`,
    });
    expect(doc.levels.map((l) => l.name)).toEqual(['L0', 'L1']);
    expect(doc.rooms.map((r) => r.name)).toContain('BEDROOM 3');
  });

  it('defaults to English names', () => {
    const doc = buildTemplate('studio');
    expect(doc.levels[0].name).toBe('Ground floor');
    expect(doc.rooms.map((r) => r.name)).toContain('Living room');
  });

  it('refuses an unknown template', () => {
    expect(() => buildTemplate('castle' as never)).toThrow(/Unknown template/);
  });
});
