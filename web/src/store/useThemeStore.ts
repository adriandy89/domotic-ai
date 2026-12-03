import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DARK_QUERY, applyThemeToDocument, prefersDark } from '../themes/dom';
import {
  DEFAULT_MODE,
  DEFAULT_STYLE,
  THEME_STORAGE_KEY,
  normalizeMode,
  normalizeStyle,
  resolveMode,
  type ResolvedMode,
  type ThemeMode,
  type ThemeStyle,
} from '../themes/registry';

interface ThemeState {
  /** What the user picked (persisted). */
  theme: ThemeMode;
  style: ThemeStyle;
  /** The mode actually painted (system resolved against the OS). Not persisted. */
  resolved: ResolvedMode;
  setTheme: (theme: ThemeMode) => void;
  setStyle: (style: ThemeStyle) => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: DEFAULT_MODE,
      style: DEFAULT_STYLE,
      resolved: resolveMode(DEFAULT_MODE, prefersDark()),
      setTheme: (theme) => {
        set({ theme: normalizeMode(theme) });
        applyState(get(), true);
      },
      setStyle: (style) => {
        set({ style: normalizeStyle(style) });
        applyState(get(), true);
      },
    }),
    {
      // Stored only on this device (spec: no backend sync).
      name: THEME_STORAGE_KEY,
      partialize: (s) => ({ theme: s.theme, style: s.style }),
      // Old entries only had `theme`; anything unknown fails closed to defaults.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<ThemeState, 'theme' | 'style'>>;
        return {
          ...current,
          theme: normalizeMode(p.theme),
          style: normalizeStyle(p.style),
        };
      },
    },
  ),
);

function applyState(state: Pick<ThemeState, 'theme' | 'style'>, animate: boolean) {
  const resolved = resolveMode(state.theme, prefersDark());
  applyThemeToDocument(resolved, state.style, animate);
  if (useThemeStore.getState().resolved !== resolved) {
    useThemeStore.setState({ resolved });
  }
}

if (typeof window !== 'undefined') {
  // localStorage hydration is synchronous, so the persisted choice is already
  // in the store here. The inline boot script painted it before React; this
  // re-applies it (and the theme-color meta) once the CSS is loaded.
  applyState(useThemeStore.getState(), false);

  // "system" follows the OS live.
  window.matchMedia?.(DARK_QUERY).addEventListener?.('change', () => {
    const state = useThemeStore.getState();
    if (state.theme === 'system') applyState(state, true);
  });
}
