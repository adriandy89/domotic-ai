import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FullscreenHost } from '../lib/page-fullscreen';
import {
  readSidePanelCollapsed,
  usePageChromeStore,
} from './usePageChromeStore';

/** A document whose full screen we drive by hand. */
function fakeHost({
  enabled = true,
  refuse = false,
}: { enabled?: boolean; refuse?: boolean } = {}) {
  const root = {} as Element;
  const host: FullscreenHost & { fullscreenElement: Element | null } = {
    fullscreenEnabled: enabled,
    fullscreenElement: null,
    documentElement: {
      requestFullscreen: vi.fn(() => {
        if (refuse) return Promise.reject(new Error('denied'));
        host.fullscreenElement = root;
        return Promise.resolve();
      }),
    },
    exitFullscreen: vi.fn(() => {
      host.fullscreenElement = null;
      return Promise.resolve();
    }),
  };
  return host;
}

const state = () => usePageChromeStore.getState();

beforeEach(() => {
  usePageChromeStore.setState({
    sidePanelCollapsed: false,
    immersive: false,
    browserFullscreen: false,
  });
});

describe('the side panel preference', () => {
  it('folds and unfolds', () => {
    state().setSidePanelCollapsed(true);
    expect(state().sidePanelCollapsed).toBe(true);
    state().setSidePanelCollapsed(false);
    expect(state().sidePanelCollapsed).toBe(false);
  });

  it('reads only a stored boolean; anything else is unfolded', () => {
    expect(readSidePanelCollapsed({ sidePanelCollapsed: true })).toBe(true);
    expect(readSidePanelCollapsed({ sidePanelCollapsed: false })).toBe(false);
    expect(readSidePanelCollapsed({ sidePanelCollapsed: 'yes' })).toBe(false);
    expect(readSidePanelCollapsed(null)).toBe(false);
    expect(readSidePanelCollapsed('true')).toBe(false);
  });
});

describe('page full screen', () => {
  it('asks the browser for full screen and hides the chrome', async () => {
    const host = fakeHost();
    await state().enterImmersive(host);
    expect(host.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ immersive: true, browserFullscreen: true });
  });

  it.each([
    ['has no full screen (iPhone Safari)', { enabled: false }],
    ['refuses it', { refuse: true }],
  ])('still hides the chrome when the browser %s', async (_, opts) => {
    const host = fakeHost(opts);
    await state().enterImmersive(host);
    expect(state()).toMatchObject({
      immersive: true,
      browserFullscreen: false,
    });
  });

  it('ends when the browser leaves full screen (Esc)', async () => {
    const host = fakeHost();
    await state().enterImmersive(host);
    host.fullscreenElement = null;
    state().onFullscreenChange(host);
    expect(state()).toMatchObject({
      immersive: false,
      browserFullscreen: false,
    });
  });

  it('is not ended by a full-screen change it never asked for', async () => {
    const host = fakeHost({ enabled: false });
    await state().enterImmersive(host);
    state().onFullscreenChange(host);
    expect(state().immersive).toBe(true);
  });

  it('leaves the browser full screen when it ends', async () => {
    const host = fakeHost();
    await state().enterImmersive(host);
    await state().exitImmersive(host);
    expect(host.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({
      immersive: false,
      browserFullscreen: false,
    });
    // Nothing to leave the second time.
    await state().exitImmersive(host);
    expect(host.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('works with no document at all', async () => {
    await state().enterImmersive(null);
    expect(state()).toMatchObject({
      immersive: true,
      browserFullscreen: false,
    });
    await state().exitImmersive(null);
    expect(state().immersive).toBe(false);
  });
});
