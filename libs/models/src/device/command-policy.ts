import { criticalCommandKeys } from './critical-actions';
import type { DeviceAction } from './protocols/types';

/** Why a command to a device is refused; null when it may be sent. */
export type CommandRefusal =
  | { reason: 'NO_CONTROL' }
  | { reason: 'UNKNOWN_ACTIONS' }
  | { reason: 'CRITICAL'; keys: string[] };

/**
 * Whether a caller may send `command` to a device, whoever the caller is
 * (a user's role on the REST API, a display's permissions). Fails closed:
 * without the right to run critical actions, a device whose actions are not
 * known is refused, and so is every key of a command to a lock or siren.
 * `actions` is read only when needed (it parses the device's attributes).
 */
export function commandRefusal(input: {
  mayControl: boolean;
  mayCritical: boolean;
  actions: () => DeviceAction[];
  command: Record<string, unknown>;
}): CommandRefusal | null {
  if (!input.mayControl) return { reason: 'NO_CONTROL' };
  if (input.mayCritical) return null;
  const actions = input.actions();
  if (actions.length === 0) return { reason: 'UNKNOWN_ACTIONS' };
  const keys = criticalCommandKeys(input.command, actions);
  return keys.length > 0 ? { reason: 'CRITICAL', keys } : null;
}
