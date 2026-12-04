import { describe, expect, it } from 'vitest';
import { emptyLayout, ROOM_KINDS } from '../../vendor/home-layout';
import { defaultFloor, roomFor } from './room-tool';

describe('defaultFloor', () => {
  it('gives wet rooms tiles, the garage concrete, the terrace stone', () => {
    expect(defaultFloor('bathroom')).toBe('tile');
    expect(defaultFloor('kitchen')).toBe('tile');
    expect(defaultFloor('garage')).toBe('concrete');
    expect(defaultFloor('terrace')).toBe('stone');
    expect(defaultFloor('living')).toBe('wood');
  });

  it('has a floor for every kind of room', () => {
    for (const kind of ROOM_KINDS) expect(defaultFloor(kind)).toBeTruthy();
  });
});

describe('roomFor', () => {
  it('is a new room with a fresh id and the floor of its kind', () => {
    const polygon: [number, number][] = [
      [0, 0],
      [3, 0],
      [3, 2],
      [0, 2],
    ];
    expect(
      roomFor(emptyLayout('G'), 'l0', polygon, 'bathroom', 'Bathroom'),
    ).toEqual({
      id: 'r1',
      levelId: 'l0',
      name: 'Bathroom',
      kind: 'bathroom',
      polygon,
      floor: 'tile',
    });
  });
});
