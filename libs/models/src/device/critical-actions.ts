import type { DeviceAction } from './protocols/types';

/** A lock: a binary action between LOCK and UNLOCK (zigbee, HA-Discovery). */
export function isLockAction(action: DeviceAction): boolean {
  return (
    String(action.valueOn).toUpperCase() === 'LOCK' &&
    String(action.valueOff).toUpperCase() === 'UNLOCK'
  );
}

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
 * The command keys that reach a critical action of the device. A key without
 * a matching action is left to validation.
 */
export function criticalCommandKeys(
  command: Record<string, unknown>,
  actions: DeviceAction[],
): string[] {
  return Object.keys(command).filter((key) =>
    actions.some((a) => a.property === key && isCriticalAction(a)),
  );
}
