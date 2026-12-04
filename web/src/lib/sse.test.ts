import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('./api', () => ({ api: { get: (...a: unknown[]) => get(...a) } }));

const { sseService } = await import('./sse');

/** What the browser's EventSource hands to the service. */
const deliver = (topic: string, payload: unknown = {}) =>
  (
    sseService as unknown as { handleMessage: (e: { data: string }) => void }
  ).handleMessage({ data: JSON.stringify({ topic, payload }) });

describe('sseService user attributes', () => {
  beforeEach(() => {
    get.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('fetches the new attributes and hands them to the listener', async () => {
    get.mockResolvedValue({ data: { theme: 'dark' } });
    const listener = vi.fn();
    sseService.onUserAttributesUpdated(listener);

    deliver('user.attributes.updated', { userId: 'u1' });

    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({ theme: 'dark' }),
    );
    expect(get).toHaveBeenCalledWith('/users/me/attributes');
  });

  it('hands nothing over when the request fails', async () => {
    get.mockRejectedValue(new Error('offline'));
    const listener = vi.fn();
    sseService.onUserAttributesUpdated(listener);

    deliver('user.attributes.updated');

    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(listener).not.toHaveBeenCalled();
  });
});
