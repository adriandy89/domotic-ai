import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  exitPageFullscreen,
  pageHost,
  requestPageFullscreen,
  type FullscreenHost,
} from '../lib/page-fullscreen';

/**
 * What surrounds a page's content: the home views' side panel (folded or
 * not, remembered on this device) and the page full screen, which hides the
 * app's menu and bars.
 */
interface PageChromeState {
  /** The right panel of a home's views (plan, 3D) folded to a rail. */
  sidePanelCollapsed: boolean;
  setSidePanelCollapsed: (collapsed: boolean) => void;
  /** The page alone on screen: no menu, header or tab bar. */
  immersive: boolean;
  /** The browser itself is full screen for it (false: the fallback). */
  browserFullscreen: boolean;
  enterImmersive: (host?: FullscreenHost | null) => Promise<void>;
  exitImmersive: (host?: FullscreenHost | null) => Promise<void>;
  /** The browser's `fullscreenchange`: leaving it (Esc) ends the mode. */
  onFullscreenChange: (host?: FullscreenHost | null) => void;
}

const STORAGE_KEY = 'home-side-panel';

/** The stored preference: a boolean, else unfolded (fail open, it is UI). */
export function readSidePanelCollapsed(persisted: unknown): boolean {
  if (!persisted || typeof persisted !== 'object') return false;
  const value = (persisted as { sidePanelCollapsed?: unknown })
    .sidePanelCollapsed;
  return value === true;
}

export const usePageChromeStore = create<PageChromeState>()(
  persist(
    (set, get) => ({
      sidePanelCollapsed: false,
      setSidePanelCollapsed: (collapsed) =>
        set({ sidePanelCollapsed: collapsed }),

      immersive: false,
      browserFullscreen: false,
      enterImmersive: async (host = pageHost()) => {
        // The chrome hides at once; the browser may take a moment (or say no).
        set({ immersive: true });
        const ok = await requestPageFullscreen(host);
        if (get().immersive) set({ browserFullscreen: ok });
        else if (ok) await exitPageFullscreen(host);
      },
      exitImmersive: async (host = pageHost()) => {
        const wasFullscreen = get().browserFullscreen;
        set({ immersive: false, browserFullscreen: false });
        if (wasFullscreen) await exitPageFullscreen(host);
      },
      onFullscreenChange: (host = pageHost()) => {
        if (get().browserFullscreen && !host?.fullscreenElement) {
          set({ immersive: false, browserFullscreen: false });
        }
      },
    }),
    {
      // Only the panel is remembered: a page never opens full screen.
      name: STORAGE_KEY,
      partialize: (s) => ({ sidePanelCollapsed: s.sidePanelCollapsed }),
      merge: (persisted, current) => ({
        ...current,
        sidePanelCollapsed: readSidePanelCollapsed(persisted),
      }),
    },
  ),
);
