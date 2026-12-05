import { isLockAction } from './protocols/shared/lock';
import {
  criticalCommandKeys,
  isCriticalAction,
} from './protocols/shared/command-policy';

// Defined with the protocols (the edge vendors them); exported from here.
export { criticalCommandKeys, isCriticalAction, isLockAction };

/** Roles that may run critical actions. Unknown or missing roles may not. */
export function mayRunCriticalActions(role: unknown): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}
