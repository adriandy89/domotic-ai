import { useEffect } from 'react';
import { usePageChromeStore } from '../store/usePageChromeStore';

/**
 * A page that offers full screen: follows the browser leaving it (Esc) and
 * ends it when the page goes away. Called by the page, not by its button,
 * which moves between rows in and out of full screen.
 */
export function usePageFullscreen() {
  useEffect(() => {
    const onChange = () => usePageChromeStore.getState().onFullscreenChange();
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      void usePageChromeStore.getState().exitImmersive();
    };
  }, []);
}
