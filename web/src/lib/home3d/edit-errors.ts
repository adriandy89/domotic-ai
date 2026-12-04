/**
 * The engine's refusal codes the editor explains in words (op results and
 * validation). Any other code gets the generic message: a raw code is never
 * shown.
 */
export const EDIT_ERROR_CODES = [
  'NOT_FOUND',
  'NOT_EMPTY',
  'NO_LEVELS',
  'NO_SPACE',
  'OUT_OF_RANGE',
  'TOO_MANY',
  'TOO_LARGE',
  'INVALID_POLYGON',
  'INVALID_AREA',
  'INVALID_NAME',
  'OPENING_OVERLAP',
  'OPENING_OUT_OF_WALL',
] as const;
export type EditErrorCode = (typeof EDIT_ERROR_CODES)[number];

export function editErrorKey(
  code: string,
): `home3d.edit.errors.${EditErrorCode | 'generic'}` {
  return (EDIT_ERROR_CODES as readonly string[]).includes(code)
    ? `home3d.edit.errors.${code as EditErrorCode}`
    : 'home3d.edit.errors.generic';
}
