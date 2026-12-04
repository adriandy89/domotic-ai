import { describe, expect, it } from 'vitest';
import { rovingIndex } from './roving';

describe('rovingIndex', () => {
  it('moves forward and backward with the arrow keys, wrapping around', () => {
    expect(rovingIndex(0, 'ArrowRight', 3)).toBe(1);
    expect(rovingIndex(2, 'ArrowRight', 3)).toBe(0);
    expect(rovingIndex(0, 'ArrowLeft', 3)).toBe(2);
    expect(rovingIndex(1, 'ArrowDown', 3)).toBe(2);
    expect(rovingIndex(1, 'ArrowUp', 3)).toBe(0);
  });

  it('jumps to the ends with Home and End', () => {
    expect(rovingIndex(1, 'Home', 4)).toBe(0);
    expect(rovingIndex(1, 'End', 4)).toBe(3);
  });

  it('starts from the ends when nothing is selected', () => {
    expect(rovingIndex(-1, 'ArrowRight', 3)).toBe(0);
    expect(rovingIndex(-1, 'ArrowLeft', 3)).toBe(2);
  });

  it('ignores other keys and empty groups', () => {
    expect(rovingIndex(0, 'Enter', 3)).toBeNull();
    expect(rovingIndex(0, 'a', 3)).toBeNull();
    expect(rovingIndex(0, 'ArrowRight', 0)).toBeNull();
  });
});
