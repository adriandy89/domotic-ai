import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyThemeToDocument } from './dom';

// Minimal DOM: attributes on <html> and a View Transitions API whose update
// callbacks run only when the test flushes them (as a browser does a frame later).
function fakeDocument() {
  const attrs: Record<string, string> = {
    'data-theme': 'light',
    'data-style': 'ocean',
  };
  const pending: (() => void)[] = [];
  const document = {
    documentElement: {
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => {
        attrs[k] = v;
      },
    },
    querySelector: () => null,
    startViewTransition: (cb: () => void) => {
      pending.push(cb);
    },
  };
  const flush = () => pending.splice(0).forEach((cb) => cb());
  return { attrs, document, flush };
}

describe('applyThemeToDocument', () => {
  let env: ReturnType<typeof fakeDocument>;

  beforeEach(() => {
    env = fakeDocument();
    vi.stubGlobal('document', env.document);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  });
  afterEach(() => {
    env.flush();
    vi.unstubAllGlobals();
  });

  it('applies immediately without animation', () => {
    applyThemeToDocument('dark', 'neon', false);
    expect(env.attrs).toEqual({ 'data-theme': 'dark', 'data-style': 'neon' });
  });

  it('applies inside the view transition when animating', () => {
    applyThemeToDocument('dark', 'ocean', true);
    expect(env.attrs['data-theme']).toBe('light');
    env.flush();
    expect(env.attrs['data-theme']).toBe('dark');
  });

  it('ends on the last requested theme after a quick A → B → A', () => {
    applyThemeToDocument('dark', 'ocean', true);
    applyThemeToDocument('light', 'ocean', true); // before the first one ran
    env.flush();
    expect(env.attrs['data-theme']).toBe('light');
  });

  it('ends on the last requested theme after a quick A → B → C', () => {
    applyThemeToDocument('dark', 'ocean', true);
    applyThemeToDocument('dark', 'neon', true);
    env.flush();
    expect(env.attrs).toEqual({ 'data-theme': 'dark', 'data-style': 'neon' });
  });
});
