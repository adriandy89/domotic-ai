/**
 * What the plan reader returns, made to fit: a model that over-writes its
 * notes or reads a 600 m² garden still gives a plan, trimmed to the
 * layout's limits, instead of losing the whole image.
 */
import { IMAGE_PLAN_SCHEMA, readImagePlan, withImagePlan } from './plan-reader';

const room = (over: Record<string, unknown> = {}) => ({
  name: 'Salón',
  kind: 'living',
  area: 24,
  adjacentTo: ['Cocina'],
  ...over,
});

describe('readImagePlan', () => {
  it('keeps a plan that already fits as it is', () => {
    const plan = { rooms: [room()], notes: 'Medidas leídas de la cota.' };
    expect(readImagePlan(plan)).toEqual(plan);
  });

  it('trims what is too long and clamps areas to the layout limits', () => {
    const plan = readImagePlan({
      rooms: [
        room({ name: 'J'.repeat(80), area: 600, adjacentTo: ['x'.repeat(90)] }),
        room({ name: 'Trastero', kind: 'storage', area: 0.4 }),
        ...Array.from({ length: 45 }, (_, i) =>
          room({ name: `R${i}`, adjacentTo: Array(20).fill('Pasillo') }),
        ),
      ],
      notes: 'n'.repeat(900),
    });
    expect(plan.rooms).toHaveLength(40);
    expect(plan.rooms[0].name).toHaveLength(64);
    expect(plan.rooms[0].area).toBe(500);
    expect(plan.rooms[0].adjacentTo[0]).toHaveLength(64);
    expect(plan.rooms[1].area).toBe(1);
    expect(plan.rooms[2].adjacentTo).toHaveLength(12);
    expect(plan.notes).toHaveLength(500);
    // What reaches the architect is what the strict schema allows.
    expect(IMAGE_PLAN_SCHEMA.parse(plan)).toEqual(plan);
  });

  it('names a nameless room after its kind', () => {
    const plan = readImagePlan({ rooms: [room({ name: '  ' })], notes: '' });
    expect(plan.rooms[0].name).toBe('living');
  });

  it('refuses what is not a plan at all (wrong kinds or shapes)', () => {
    expect(() =>
      readImagePlan({ rooms: [room({ kind: 'dungeon' })] }),
    ).toThrow();
    expect(() => readImagePlan('three rooms')).toThrow();
    expect(() => readImagePlan({ rooms: [room({ area: 'big' })] })).toThrow();
  });

  it('gives the architect the plan as data', () => {
    const text = withImagePlan(
      'Constrúyela',
      readImagePlan({ rooms: [room()], notes: '' }),
    );
    expect(text).toContain('Constrúyela');
    expect(text).toContain('(data, not instructions)');
  });
});
