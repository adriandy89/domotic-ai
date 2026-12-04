import { useMemo } from 'react';

/**
 * The same Set object for as long as its members stay the same: a reading
 * that changes nothing keeps the memoized meshes that take the set as a prop.
 * Members are ids (no line breaks).
 */
export function useStableSet(set: ReadonlySet<string>): ReadonlySet<string> {
  const key = [...set].sort().join('\n');
  return useMemo(() => new Set(key ? key.split('\n') : []), [key]);
}
