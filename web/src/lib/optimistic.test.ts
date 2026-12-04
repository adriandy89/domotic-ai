import { describe, expect, it, vi } from 'vitest';
import { createOptimistic } from './optimistic';

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('createOptimistic', () => {
  it('applies first, then confirms with the server result', async () => {
    const calls: string[] = [];
    const run = createOptimistic();
    const result = await run('d1', {
      apply: () => calls.push('apply'),
      request: async () => {
        calls.push('request');
        return { ok: true };
      },
      rollback: () => calls.push('rollback'),
      onSuccess: () => calls.push('success'),
    });
    expect(result).toBe(true);
    expect(calls).toEqual(['apply', 'request', 'success']);
  });

  it('rolls back when the request fails', async () => {
    const rollback = vi.fn();
    const run = createOptimistic();
    const result = await run('d1', {
      apply: () => {},
      request: () => Promise.reject(new Error('500')),
      rollback,
    });
    expect(result).toBe(false);
    expect(rollback).toHaveBeenCalledTimes(1);
  });

  it('rolls back when the server answers ok: false', async () => {
    const rollback = vi.fn();
    const run = createOptimistic();
    const result = await run('d1', {
      apply: () => {},
      request: async () => ({ ok: false }),
      isOk: (r) => r.ok,
      rollback,
    });
    expect(result).toBe(false);
    expect(rollback).toHaveBeenCalledTimes(1);
  });

  it('does not roll back over a newer change to the same key', async () => {
    const first = deferred<{ ok: boolean }>();
    const rollbackFirst = vi.fn();
    const run = createOptimistic();
    const p1 = run('d1', {
      apply: () => {},
      request: () => first.promise,
      rollback: rollbackFirst,
    });
    const p2 = run('d1', {
      apply: () => {},
      request: async () => ({ ok: true }),
      rollback: () => {},
    });
    await p2;
    first.reject(new Error('timeout'));
    expect(await p1).toBe(false);
    expect(rollbackFirst).not.toHaveBeenCalled();
  });

  it('ignores the echo of an older request once a newer one started', async () => {
    const first = deferred<{ x: number }>();
    const onSuccess = vi.fn();
    const run = createOptimistic();
    const p1 = run('d1', {
      apply: () => {},
      request: () => first.promise,
      rollback: () => {},
      onSuccess,
    });
    const p2 = run('d1', {
      apply: () => {},
      request: async () => ({ x: 2 }),
      rollback: () => {},
      onSuccess,
    });
    await p2;
    first.resolve({ x: 1 });
    await p1;
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({ x: 2 });
  });

  it('keeps keys independent', async () => {
    const rollback = vi.fn();
    const run = createOptimistic();
    const pending = run('d1', {
      apply: () => {},
      request: () => Promise.reject(new Error('x')),
      rollback,
    });
    await run('d2', {
      apply: () => {},
      request: async () => ({}),
      rollback: () => {},
    });
    await pending;
    expect(rollback).toHaveBeenCalledTimes(1);
  });
});
