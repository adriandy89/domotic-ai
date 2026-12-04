/**
 * Visual theme registry: the user picks a colour MODE (light/dark/system) and a
 * STYLE (palette + typography + radius + surface). Both are applied as
 * attributes on <html> (`data-theme`, `data-style`); the tokens live in
 * `src/styles/themes/<style>.css`.
 *
 * Kept free of DOM/React so it can be imported by vite.config.ts (boot script)
 * and unit-tested.
 */

export const THEME_STYLES = [
  'ocean',
  'aurora',
  'forest',
  'sunset',
  'graphite',
  'neon',
  'contrast',
] as const;
export type ThemeStyle = (typeof THEME_STYLES)[number];
export const DEFAULT_STYLE: ThemeStyle = 'ocean';

export const THEME_MODES = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedMode = 'light' | 'dark';
export const DEFAULT_MODE: ThemeMode = 'system';

/** localStorage key used by the zustand persist middleware (useThemeStore). */
export const THEME_STORAGE_KEY = 'theme-storage';

export function isThemeStyle(value: unknown): value is ThemeStyle {
  return (
    typeof value === 'string' &&
    (THEME_STYLES as readonly string[]).includes(value)
  );
}

/** Unknown/corrupt values fail closed to the default style. */
export function normalizeStyle(value: unknown): ThemeStyle {
  return isThemeStyle(value) ? value : DEFAULT_STYLE;
}

export function normalizeMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : DEFAULT_MODE;
}

export function resolveMode(
  mode: ThemeMode,
  prefersDark: boolean,
): ResolvedMode {
  if (mode === 'system') return prefersDark ? 'dark' : 'light';
  return mode;
}
