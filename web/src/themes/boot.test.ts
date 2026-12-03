import { describe, expect, it } from 'vitest';
import { bootThemeScript, resolveBootTheme } from './boot';
import { THEME_STORAGE_KEY, THEME_STYLES } from './registry';

const persisted = (state: unknown) => JSON.stringify({ state, version: 0 });

describe('resolveBootTheme', () => {
  it('applies the persisted mode and style', () => {
    expect(
      resolveBootTheme(
        persisted({ theme: 'dark', style: 'aurora' }),
        false,
        THEME_STYLES,
      ),
    ).toEqual({ theme: 'dark', style: 'aurora' });
  });

  it('follows the OS for system mode', () => {
    const raw = persisted({ theme: 'system', style: 'forest' });
    expect(resolveBootTheme(raw, true, THEME_STYLES).theme).toBe('dark');
    expect(resolveBootTheme(raw, false, THEME_STYLES).theme).toBe('light');
  });

  it('keeps old storage (theme only, no style) working', () => {
    expect(
      resolveBootTheme(persisted({ theme: 'light' }), true, THEME_STYLES),
    ).toEqual({
      theme: 'light',
      style: 'ocean',
    });
  });

  it('falls back to defaults on missing or corrupt storage', () => {
    expect(resolveBootTheme(null, true, THEME_STYLES)).toEqual({
      theme: 'dark',
      style: 'ocean',
    });
    expect(resolveBootTheme('{not json', false, THEME_STYLES)).toEqual({
      theme: 'light',
      style: 'ocean',
    });
    expect(resolveBootTheme('"just a string"', false, THEME_STYLES).style).toBe(
      'ocean',
    );
    expect(resolveBootTheme(persisted(null), false, THEME_STYLES).style).toBe(
      'ocean',
    );
  });

  it('never applies an unknown style or mode', () => {
    expect(
      resolveBootTheme(
        persisted({ theme: 'sepia', style: 'x"><script>' }),
        false,
        THEME_STYLES,
      ),
    ).toEqual({ theme: 'light', style: 'ocean' });
  });
});

describe('bootThemeScript', () => {
  function run(stored: string | null, prefersDark: boolean) {
    const attrs: Record<string, string> = {};
    const localStorage = {
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? stored : null),
    };
    const window = { matchMedia: () => ({ matches: prefersDark }) };
    const document = {
      documentElement: {
        setAttribute: (k: string, v: string) => (attrs[k] = v),
      },
    };
    // The script is inlined in index.html: execute it exactly as the browser would.
    new Function('localStorage', 'window', 'document', bootThemeScript())(
      localStorage,
      window,
      document,
    );
    return attrs;
  }

  it('sets data-theme and data-style before React mounts', () => {
    expect(run(persisted({ theme: 'dark', style: 'neon' }), false)).toEqual({
      'data-theme': 'dark',
      'data-style': 'neon',
    });
  });

  it('uses defaults when nothing is stored', () => {
    expect(run(null, false)).toEqual({
      'data-theme': 'light',
      'data-style': 'ocean',
    });
  });

  it('never throws, even if storage access fails', () => {
    const script = bootThemeScript();
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(() =>
      new Function('localStorage', 'window', 'document', script)(
        throwing,
        {},
        {},
      ),
    ).not.toThrow();
  });
});
