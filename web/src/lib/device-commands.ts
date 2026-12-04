import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { api } from './api';
import { isRateLimited } from './rate-limit';

interface CommandResponse {
  ok?: boolean;
  code?: string;
  error?: string;
  validationErrors?: { property: string; message: string }[];
}

/**
 * Send a command to a device and surface failures as a toast. The endpoint
 * returns 200 even when the device layer rejects the command
 * (`{ ok: false, validationErrors }`), so that case is reported too —
 * otherwise a rejected command looks like a no-op.
 */
export async function sendDeviceCommand(
  t: TFunction,
  deviceId: string,
  command: Record<string, unknown>,
): Promise<boolean> {
  try {
    const res = await api.post('/devices/command/send', {
      device_id: deviceId,
      command,
    });
    const data = res.data as CommandResponse | undefined;
    if (data && data.ok === false) {
      if (data.code === 'FORBIDDEN_ROLE') {
        // Locks, sirens and unknown devices need a MANAGER or ADMIN (the
        // server decides).
        toast.error(t('devices.card.forbiddenRole'));
        return false;
      }
      const detail =
        data.validationErrors?.map((e) => e.message).join(' · ') ||
        data.error ||
        data.code ||
        '';
      console.error('Command rejected:', deviceId, command, data);
      toast.error(t('devices.card.commandFailed'), { description: detail });
      return false;
    }
    return true;
  } catch (error) {
    console.error('Failed to send command:', error);
    // A 429 already has its own notice (api.ts).
    if (!isRateLimited(error)) toast.error(t('devices.card.commandError'));
    return false;
  }
}
