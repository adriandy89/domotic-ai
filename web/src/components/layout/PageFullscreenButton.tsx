import { Maximize2, Minimize2 } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { usePageChromeStore } from '../../store/usePageChromeStore';
import { Button } from '../ui/button';
import { Tooltip } from '../ui/tooltip';

/**
 * The button sits in the title row, and beside the tabs in full screen: a
 * keyboard user's focus follows it from one to the other. Set while the old
 * one leaves, read when the new one arrives (the same commit).
 */
let refocus = false;

/**
 * Puts the page alone on screen: the browser's full screen, with the app's
 * menu and bars hidden (only those where the browser has no full screen).
 * Esc or the same button leaves; so does leaving the page, which calls
 * `usePageFullscreen`.
 */
export function PageFullscreenButton() {
  const { t } = useTranslation();
  const immersive = usePageChromeStore((s) => s.immersive);
  const ref = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (refocus) {
      refocus = false;
      ref.current?.focus();
    }
    const el = ref.current;
    return () => {
      // Only from the keyboard: after a click, focus would pop the tooltip.
      if (el !== document.activeElement || !el?.matches(':focus-visible'))
        return;
      refocus = true;
      // Nothing took it in this commit (the page went away): forget it.
      queueMicrotask(() => {
        refocus = false;
      });
    };
  }, []);

  const label = immersive
    ? t('map.fullscreen.exit')
    : t('map.fullscreen.enter');
  return (
    <Tooltip content={label} side="bottom">
      <Button
        ref={ref}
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
