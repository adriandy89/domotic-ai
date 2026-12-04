import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
const toastError = vi.fn();
vi.mock('./api', () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a) },
}));

const { sendDeviceCommand } = await import('./device-commands');
const t = ((key: string) => key) as never;

describe('sendDeviceCommand', () => {
  beforeEach(() => {
    post.mockReset();
    toastError.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('reports a role refusal (lock or siren) as such', async () => {
    post.mockResolvedValue({ data: { ok: false, code: 'FORBIDDEN_ROLE' } });
    await expect(sendDeviceCommand(t, 'd1', { state: 'UNLOCK' })).resolves.toBe(
      false,
    );
    expect(toastError).toHaveBeenCalledWith('devices.card.forbiddenRole');
  });

  it('reports a device rejection with its detail', async () => {
    post.mockResolvedValue({
      data: {
        ok: false,
        validationErrors: [{ property: 'x', message: 'bad' }],
      },
    });
    await sendDeviceCommand(t, 'd1', { x: 1 });
    expect(toastError).toHaveBeenCalledWith('devices.card.commandFailed', {
      description: 'bad',
    });
  });

  it('leaves a 429 to the rate-limit notice (no second toast)', async () => {
    post.mockRejectedValue({ isAxiosError: true, response: { status: 429 } });
    await expect(sendDeviceCommand(t, 'd1', { state: 'ON' })).resolves.toBe(
      false,
    );
    expect(toastError).not.toHaveBeenCalled();
  });

  it('reports any other failure to send', async () => {
    post.mockRejectedValue(new Error('network'));
    await sendDeviceCommand(t, 'd1', { state: 'ON' });
    expect(toastError).toHaveBeenCalledWith('devices.card.commandError');
  });

  it('succeeds silently', async () => {
    post.mockResolvedValue({ data: { ok: true } });
    await expect(sendDeviceCommand(t, 'd1', { state: 'ON' })).resolves.toBe(
      true,
    );
    expect(toastError).not.toHaveBeenCalled();
  });
});
