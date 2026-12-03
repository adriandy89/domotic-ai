/**
 * Where focus goes back to when a dialog closes. A dialog opened from a
 * menu item is mounted after the menu (and its focused item) is gone, so
 * the menu remembers its trigger when an item is chosen and the dialog
 * takes it when it opens.
 */

/** A remembered opener is only used by a dialog that opens right after. */
export const OPENER_TTL_MS = 1000;

let opener: { element: HTMLElement; at: number } | null = null;

export function rememberOpener(element: HTMLElement | null, now = Date.now()) {
  opener = element ? { element, at: now } : null;
}

/** Can focus go back to this element? */
export function isReturnTarget(
  element: Element | null,
): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element !== document.body &&
    element.isConnected &&
    !element.closest('[role="menu"]')
  );
}

/**
 * The element a dialog opening now should return focus to: the focused
 * element if usable, else a menu trigger remembered just before. Taking it
 * clears it, so a stale one is never reused.
 */
export function takeReturnTarget(
  active: Element | null,
  now = Date.now(),
): HTMLElement | null {
  const remembered = opener;
  opener = null;
  if (isReturnTarget(active)) return active;
  if (
    remembered &&
    now - remembered.at <= OPENER_TTL_MS &&
    isReturnTarget(remembered.element)
  )
    return remembered.element;
  return null;
}
