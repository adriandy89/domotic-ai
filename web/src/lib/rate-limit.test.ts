import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a) },
}));
vi.mock('i18next', () => ({
  default: {
    t: (key: string, opts?: object) =>
      opts ? `${key} ${JSON.stringify(opts)}` : key,
  },
}));

const { isRateLimited, notifyTooManyRequests, retryAfterSeconds } =
  await import('./rate-limit');
const { api } = await import('./api');

describe('retryAfterSeconds', () => {
  it.each([
    ['7', 7],
    [' 12 ', 12],
    [3, 3],
    ['1.2', 2],
  ])('reads %j as %d s', (value, seconds) => {
    expect(retryAfterSeconds(value)).toBe(seconds);
  });

  it.each([
    undefined,
    null,
    '',
    '0',
    '-5',
    'soon',
    'Wed, 21 Oct 2026 07:28:00 GMT',
    ['7'],
  ])('has no wait for %j', (value) => {
    expect(retryAfterSeconds(value)).toBeNull();
  });
});

describe('isRateLimited', () => {
  it('spots a 429 and nothing else', () => {
    expect(isRateLimited({ response: { status: 429 } })).toBe(true);
    expect(isRateLimited({ response: { status: 500 } })).toBe(false);
    expect(isRateLimited(new Error('network'))).toBe(false);
    expect(isRateLimited(null)).toBe(false);
  });
});

describe('notifyTooManyRequests', () => {
  beforeEach(() => toastError.mockReset());

  it('says how long to wait when the API tells', () => {
    notifyTooManyRequests('30');
    expect(toastError).toHaveBeenCalledWith(
      'common.errors.tooManyRequestsWait {"seconds":30}',
      { id: 'too-many-requests' },
    );
  });

  it.each([
    ['90', 'common.errors.tooManyRequestsWaitMinutes {"minutes":2}'],
    ['3600', 'common.errors.tooManyRequestsWaitHours {"hours":1}'],
    ['5400', 'common.errors.tooManyRequestsWaitHours {"hours":2}'],
  ])('reads a long wait (%s s) in minutes or hours', (value, text) => {
    notifyTooManyRequests(value);
    expect(toastError).toHaveBeenCalledWith(text, { id: 'too-many-requests' });
  });

  it('asks to wait a moment otherwise', () => {
    notifyTooManyRequests(undefined);
    expect(toastError).toHaveBeenCalledWith('common.errors.tooManyRequests', {
      id: 'too-many-requests',
    });
  });
});

describe('api client on a 429', () => {
  beforeEach(() => toastError.mockReset());

  const answering =
    (status: number, headers: Record<string, string>): AxiosAdapter =>
    (config) =>
      Promise.reject(
        new AxiosError('rejected', 'ERR_BAD_REQUEST', config, null, {
          status,
          statusText: '',
          headers,
          config,
          data: {},
        } as AxiosResponse),
      );

  it('shows the wait and still rejects for the caller', async () => {
    await expect(
      api.get('/x', { adapter: answering(429, { 'retry-after': '9' }) }),
    ).rejects.toBeInstanceOf(AxiosError);
    expect(toastError).toHaveBeenCalledWith(
      'common.errors.tooManyRequestsWait {"seconds":9}',
      { id: 'too-many-requests' },
    );
  });

  it('leaves a 429 with a code to its caller (AI daily limit)', async () => {
    const adapter: AxiosAdapter = (config) =>
      Promise.reject(
        new AxiosError('rejected', 'ERR_BAD_REQUEST', config, null, {
          status: 429,
          statusText: '',
          headers: { 'retry-after': '3600' },
          config,
          data: { code: 'AI_DAILY_LIMIT' },
        } as AxiosResponse),
      );
    await expect(api.get('/x', { adapter })).rejects.toBeInstanceOf(AxiosError);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('stays quiet on other errors', async () => {
    await expect(
      api.get('/x', { adapter: answering(500, {}) }),
    ).rejects.toBeInstanceOf(AxiosError);
    expect(toastError).not.toHaveBeenCalled();
  });
});
