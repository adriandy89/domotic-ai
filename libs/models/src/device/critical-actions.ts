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
 * The command keys that reach a critical action of the device. On a device
 * with any critical action, a key that is not one of its declared
 * non-critical actions counts as critical too: validation lets meta-controls
 * through (`write`/`read` raw cluster access, `state_<endpoint>`, `effect`…)
 * that can unlock or silence the device without naming its action.
 */
export function criticalCommandKeys(
  command: Record<string, unknown>,
  actions: DeviceAction[],
): string[] {
  const hasCritical = actions.some(isCriticalAction);
  return Object.keys(command).filter((key) => {
    const action = actions.find((a) => a.property === key);
    if (!action) return hasCritical;
    return isCriticalAction(action);
  });
}
