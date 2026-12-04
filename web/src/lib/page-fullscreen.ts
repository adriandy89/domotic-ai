/**
 * The browser's full screen for a whole page (the Fullscreen API on the
 * document, so menus, dialogs and tooltips portalled to <body> still show).
 * The host is the document; tests pass a fake.
 */
export interface FullscreenHost {
  fullscreenEnabled?: boolean;
  readonly fullscreenElement: Element | null;
  documentElement: {
    requestFullscreen?: (options?: FullscreenOptions) => Promise<void>;
  };
  exitFullscreen?: () => Promise<void>;
}

/** The page's document, or null outside a browser. */
export const pageHost = (): FullscreenHost | null =>
  typeof document === 'undefined' ? null : document;

/**
 * Asks for full screen. False when the browser has none (iPhone Safari) or
 * refuses it (no user gesture, a policy): the caller falls back.
 */
export async function requestPageFullscreen(
  host: FullscreenHost | null,
): Promise<boolean> {
  const request = host?.documentElement.requestFullscreen;
  if (!host || host.fullscreenEnabled === false || !request) return false;
  try {
    await request.call(host.documentElement, { navigationUI: 'hide' });
    return host.fullscreenElement !== null;
  } catch {
    return false;
  }
}

/** Leaves full screen, if the page is in it. */
export async function exitPageFullscreen(
  host: FullscreenHost | null,
): Promise<void> {
  if (!host?.fullscreenElement || !host.exitFullscreen) return;
  try {
    await host.exitFullscreen.call(host);
  } catch {
    // Already left (the user pressed Esc meanwhile).
  }
}
