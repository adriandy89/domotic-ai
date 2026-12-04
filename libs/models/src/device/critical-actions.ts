import { isLockAction } from './protocols/shared/lock';
import type { DeviceAction } from './protocols/types';

// Defined with the protocols (the edge vendors them); exported from here.
export { isLockAction };

/**
 * Actions with physical-security weight — opening a lock, sounding a siren —
 * that only a MANAGER or ADMIN may trigger, on every channel (the REST
 * command endpoint already needs MANAGER).
 */
export function isCriticalAction(action: DeviceAction): boolean {
  return (
    isLockAction(action) ||
    action.property === 'warning' || // zigbee siren (mode/level/duration)
    (action.type === 'binary' && action.property === 'alarm')
  );
}

/** Roles that may run critical actions. Unknown or missing roles may not. */
export function mayRunCriticalActions(role: unknown): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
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
