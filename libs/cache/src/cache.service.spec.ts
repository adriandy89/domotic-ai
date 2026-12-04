import { CacheService } from './cache.service';

/** Fake node-redis v5 client: scanIterator yields batches (string[]). */
function fakeClient(keys: string[]) {
  const store = new Set(keys);
  return {
    isReady: true,
    store,
    async *scanIterator(opts: { MATCH?: string } = {}) {
      const re = new RegExp(
        `^${(opts.MATCH ?? '*')
          .split('*')
          .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')}$`,
      );
      const all = [...store].filter((k) => re.test(k));
      for (let i = 0; i < all.length; i += 2) yield all.slice(i, i + 2);
    },
    keys: jest.fn(),
    unlink: jest.fn(async (ks: string[]) => {
      ks.forEach((k) => store.delete(k));
      return ks.length;
    }),
    flushAll: jest.fn(),
  };
}

describe('CacheService.flushAllExcept', () => {
  it('deletes cache keys but keeps sessions and BullMQ queues', async () => {
    const svc = new CacheService({ redisUrl: 'redis://unused', name: 't' });
    const client = fakeClient([
      'home:abc:org',
      'reports:energy:{}:x',
      'sess:123',
      'bull:schedules:repeat:1',
      'bull:rules-delayed:42',
      'device:uid:1',
    ]);
    (svc as any).client = client;

    const deleted = await svc.flushAllExcept(['sess:', 'bull:']);

    expect(deleted).toBe(3);
    expect([...client.store].sort()).toEqual([
      'bull:rules-delayed:42',
      'bull:schedules:repeat:1',
      'sess:123',
    ]);
    expect(client.flushAll).not.toHaveBeenCalled();
  });

  it('is a no-op when the client is not ready', async () => {
    const svc = new CacheService({ redisUrl: 'redis://unused', name: 't' });
    (svc as any).client = { isReady: false };
    await expect(svc.flushAllExcept(['sess:'])).resolves.toBe(0);
  });
});

describe('CacheService.keys', () => {
  it('collects matching keys with SCAN, never KEYS', async () => {
    const svc = new CacheService({ redisUrl: 'redis://unused', name: 't' });
    const client = fakeClient([
      'sess:a',
      'sess:b',
      'sess:c',
      'bull:x',
      'home:1',
    ]);
    (svc as any).client = client;

    await expect(svc.keys('sess:*')).resolves.toEqual([
      'sess:a',
      'sess:b',
      'sess:c',
    ]);
    expect(client.keys).not.toHaveBeenCalled();
  });
});

describe('CacheService.getDel', () => {
  /** The service with a fake node-redis client. */
  const withClient = (client: unknown) => {
    const svc = new CacheService({ redisUrl: 'redis://unused', name: 't' });
    (svc as unknown as { client: unknown }).client = client;
    return svc;
  };

  it('reads a value and deletes it in one command', async () => {
    const client = {
      isReady: true,
      getDel: jest.fn().mockResolvedValue(JSON.stringify({ a: 1 })),
    };
    const svc = withClient(client);
    await expect(svc.getDel('k')).resolves.toEqual({ a: 1 });
    expect(client.getDel).toHaveBeenCalledWith('k');
  });

  it('gives null for a missing key, a client not ready or an error', async () => {
    const missing = withClient({
      isReady: true,
      getDel: jest.fn().mockResolvedValue(null),
    });
    await expect(missing.getDel('k')).resolves.toBeNull();
    const notReady = withClient({ isReady: false, getDel: jest.fn() });
    await expect(notReady.getDel('k')).resolves.toBeNull();
    const failing = withClient({
      isReady: true,
      getDel: jest.fn().mockRejectedValue(new Error('down')),
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(failing.getDel('k')).resolves.toBeNull();
  });
});
