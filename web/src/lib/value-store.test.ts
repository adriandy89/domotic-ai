import { describe, expect, it, vi } from 'vitest';
import { createValueStore } from './value-store';

describe('createValueStore', () => {
  it('returns the initial value', () => {
    expect(createValueStore(false).get()).toBe(false);
  });

  it('notifies subscribers when the value changes', () => {
    const store = createValueStore(false);
    const listener = vi.fn();
    store.subscribe(listener);
    store.set(true);
    expect(store.get()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the value is unchanged', () => {
    const store = createValueStore(false);
    const listener = vi.fn();
    store.subscribe(listener);
    store.set(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying after unsubscribe', () => {
    const store = createValueStore(0);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.set(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps notifying other listeners if one throws', () => {
    const store = createValueStore('a');
    const bad = vi.fn(() => {
      throw new Error('boom');
    });
    const good = vi.fn();
    store.subscribe(bad);
    store.subscribe(good);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.set('b');
    expect(good).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
