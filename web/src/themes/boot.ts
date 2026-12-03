import { THEME_STORAGE_KEY, THEME_STYLES } from './registry';

/**
 * Decide the attributes to paint with BEFORE React mounts (no theme flash).
 *
 * IMPORTANT: this function is serialised with Function#toString into an inline
 * <script> in index.html (see bootThemeScript), so it must be self-contained:
 * no references to imports, closures or helpers outside its own body.
 * Unknown values fail closed to the first (default) style / system mode.
 */
export function resolveBootTheme(
  raw: string | null,
  prefersDark: boolean,
  styles: readonly string[],
): { theme: 'light' | 'dark'; style: string } {
  let mode: unknown = 'system';
  let style: unknown = styles[0];
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    const state = parsed && typeof parsed === 'object' ? parsed.state : null;
    if (state && typeof state === 'object') {
      mode = state.theme;
      style = state.style;
    }
  } catch {
    // Corrupt storage: keep the defaults.
  }
  const theme =
    mode === 'dark' || (mode !== 'light' && prefersDark) ? 'dark' : 'light';
  const validStyle =
    typeof style === 'string' && styles.indexOf(style) !== -1
      ? style
      : styles[0];
  return { theme, style: validStyle };
}

/** Inline script for index.html (injected by a Vite plugin). Never throws. */
export function bootThemeScript(): string {
  return (
    '(function(){try{' +
    `var r=(${resolveBootTheme.toString()})(` +
    `localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}),` +
    "window.matchMedia('(prefers-color-scheme: dark)').matches," +
    `${JSON.stringify(THEME_STYLES)});` +
    'var d=document.documentElement;' +
    "d.setAttribute('data-theme',r.theme);" +
    "d.setAttribute('data-style',r.style);" +
    '}catch(e){}})();'
  );
}
