import { Maximize2, Minimize2 } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { usePageChromeStore } from '../../store/usePageChromeStore';
import { Button } from '../ui/button';
import { Tooltip } from '../ui/tooltip';

/**
 * Puts the page alone on screen: the browser's full screen, with the app's
 * menu and bars hidden (only those where the browser has no full screen).
 * Esc or the same button leaves; so does leaving the page.
 */
export function PageFullscreenButton() {
  const { t } = useTranslation();
  const immersive = usePageChromeStore((s) => s.immersive);

  useEffect(() => {
    const onChange = () => usePageChromeStore.getState().onFullscreenChange();
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      void usePageChromeStore.getState().exitImmersive();
    };
  }, []);

  const label = immersive
    ? t('map.fullscreen.exit')
    : t('map.fullscreen.enter');
  return (
    <Tooltip content={label} side="bottom">
      <Button
        variant="outline"
        size="icon"
        className="h-9 w-9"
        aria-label={label}
        aria-pressed={immersive}
        onClick={() => {
          const chrome = usePageChromeStore.getState();
          void (immersive ? chrome.exitImmersive() : chrome.enterImmersive());
        }}
      >
        {immersive ? (
          <Minimize2 className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
        )}
      </Button>
    </Tooltip>
  );
}
