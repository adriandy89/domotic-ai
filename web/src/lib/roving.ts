const NEXT_KEYS = ['ArrowRight', 'ArrowDown'];
const PREV_KEYS = ['ArrowLeft', 'ArrowUp'];

/**
 * Arrow-key navigation for radio groups (roving tabindex): the index to select
 * for `key`, wrapping around, or null if the key does not navigate.
 * `current` is -1 when nothing is selected.
 */
export function rovingIndex(
  current: number,
  key: string,
  count: number,
): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (NEXT_KEYS.includes(key)) return current < 0 ? 0 : (current + 1) % count;
  if (PREV_KEYS.includes(key))
    return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}
