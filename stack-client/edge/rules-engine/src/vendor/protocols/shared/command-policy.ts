import type { DeviceAction } from '../types';
import { isLockAction } from './lock';

/**
 * Actions with physical-security weight — opening a lock, sounding a siren —
 * that only a MANAGER or ADMIN may trigger, on every channel (the REST
 * command endpoint already needs MANAGER). Defined with the protocols so the
 * edge vendors it and enforces the same rule offline (display hub).
 */
export function isCriticalAction(action: DeviceAction): boolean {
  return (
    isLockAction(action) ||
    action.property === 'warning' || // zigbee siren (mode/level/duration)
    (action.type === 'binary' && action.property === 'alarm')
  );
}

/**
 * The command keys that need a MANAGER or ADMIN: on a lock or siren, every
 * one of them. Its other settings are not harmless: a keypad PIN
 * (`pin_code`) opens the door in person, and meta-controls (`write`/`read`
 * raw cluster access, `state_<endpoint>`, `effect`…) can unlock or silence it
 * without naming its action. On any other device, none.
 */
export function criticalCommandKeys(
  command: Record<string, unknown>,
  actions: DeviceAction[],
): string[] {
  return actions.some(isCriticalAction) ? Object.keys(command) : [];
}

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
