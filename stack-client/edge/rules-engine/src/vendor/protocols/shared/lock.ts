import type { DeviceAction } from '../types';

/**
 * A lock: a binary action between LOCK and UNLOCK (zigbee, HA-Discovery).
 * Its commands are taken literally: "off", "on" or "toggle" are never
 * turned into LOCK or UNLOCK, so an "off" meant for a light fails
 * validation instead of opening the door.
 */
export function isLockAction(action: DeviceAction): boolean {
  return (
    String(action.valueOn).toUpperCase() === 'LOCK' &&
    String(action.valueOff).toUpperCase() === 'UNLOCK'
  );
}
