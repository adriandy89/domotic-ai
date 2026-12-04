import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasWebGL, resetWebGLCache } from './webgl';

function fakeCanvas(contexts: Record<string, unknown>) {
  const loseContext = vi.fn();
  const getContext = vi.fn((kind: string) =>
    kind in contexts
      ? { getExtension: () => ({ loseContext }), ...(contexts[kind] as object) }
      : null,
  );
  return {
    canvas: { getContext } as unknown as HTMLCanvasElement,
    getContext,
    loseContext,
  };
}

describe('hasWebGL', () => {
  beforeEach(() => resetWebGLCache());

  it('is true with WebGL 2 and releases the probe context', () => {
    const { canvas, loseContext } = fakeCanvas({ webgl2: {} });
    expect(hasWebGL(() => canvas)).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('falls back to WebGL 1', () => {
    const { canvas } = fakeCanvas({ webgl: {} });
    expect(hasWebGL(() => canvas)).toBe(true);
  });

  it('is false without any context', () => {
    const { canvas } = fakeCanvas({});
    expect(hasWebGL(() => canvas)).toBe(false);
  });

  it('is false when probing throws', () => {
    expect(
      hasWebGL(() => {
        throw new Error('no canvas');
      }),
    ).toBe(false);
  });

  it('probes only once', () => {
    const { canvas, getContext } = fakeCanvas({ webgl2: {} });
    hasWebGL(() => canvas);
    hasWebGL(() => canvas);
    expect(getContext).toHaveBeenCalledTimes(1);
  });
});
