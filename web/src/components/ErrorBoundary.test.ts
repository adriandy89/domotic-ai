import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

describe('ErrorBoundary state', () => {
  it('captures a render error', () => {
    const error = new Error('boom');
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ error });
  });

  it('clears the error when the reset key (route) changes', () => {
    const state = { error: new Error('boom'), resetKey: '/devices' };
    expect(
      ErrorBoundary.getDerivedStateFromProps(
        { children: null, resetKey: '/rules' },
        state,
      ),
    ).toEqual({ error: null, resetKey: '/rules' });
  });

  it('keeps the error while the reset key is the same', () => {
    const state = { error: new Error('boom'), resetKey: '/devices' };
    expect(
      ErrorBoundary.getDerivedStateFromProps(
        { children: null, resetKey: '/devices' },
        state,
      ),
    ).toBeNull();
  });
});
