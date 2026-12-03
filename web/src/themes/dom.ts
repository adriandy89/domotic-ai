/**
 * Browser-only helpers that apply a theme to the document. The pure decision
 * logic lives in registry.ts / boot.ts (unit-tested).
 */
import type { ResolvedMode, ThemeStyle } from './registry';

export const DARK_QUERY = '(prefers-color-scheme: dark)';

export function prefersDark(): boolean {
  return (
    typeof window !== 'undefined' && !!window.matchMedia?.(DARK_QUERY).matches
  );
}

function prefersReducedMotion(): boolean {
  return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Resolve any CSS colour (oklch, var…) to rgb() via a 1px canvas. */
function toRgb(color: string): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Keep the browser/PWA chrome (<meta name="theme-color">) in step with the background. */
function syncThemeColor(): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const background = getComputedStyle(document.documentElement)
    .getPropertyValue('--background')
    .trim();
  const rgb = background ? toRgb(background) : null;
  if (rgb) meta.setAttribute('content', rgb);
}

/**
 * Set data-theme/data-style on <html>. With `animate`, cross-fade through the
 * View Transitions API when available and motion is allowed.
 */
export function applyThemeToDocument(
  mode: ResolvedMode,
  style: ThemeStyle,
  animate: boolean,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (
    root.getAttribute('data-theme') === mode &&
    root.getAttribute('data-style') === style
  ) {
    syncThemeColor();
    return;
  }
  const update = () => {
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-style', style);
    syncThemeColor();
  };
  if (
    animate &&
    typeof document.startViewTransition === 'function' &&
    !prefersReducedMotion()
  ) {
    document.startViewTransition(update);
  } else {
    update();
  }
}
