let cached: boolean | undefined;

/**
 * Whether this browser can draw WebGL. The probe context is released at
 * once, and the answer is kept: browsers cap live contexts.
 */
export function hasWebGL(
  create: () => HTMLCanvasElement = () => document.createElement('canvas'),
): boolean {
  if (cached !== undefined) return cached;
  try {
    const canvas = create();
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    cached = gl !== null;
  } catch {
    cached = false;
  }
  return cached;
}

/** For tests: forget the cached answer. */
export function resetWebGLCache(): void {
  cached = undefined;
}
