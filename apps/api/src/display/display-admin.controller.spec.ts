/**
 * DisplayAdminController — only a MANAGER (or an ADMIN) reaches the display
 * admin: PermissionsGuard reads each handler's metadata.
 */
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../auth/guards';
import { DisplayAdminController } from './display-admin.controller';

const HANDLERS = ['list', 'create', 'revoke'] as const;

function canActivate(handler: (typeof HANDLERS)[number], role?: string) {
  const guard = new PermissionsGuard(new Reflector());
  const context = {
    getHandler: () => DisplayAdminController.prototype[handler],
    getClass: () => DisplayAdminController,
    switchToHttp: () => ({
      getRequest: () => ({ user: role ? { id: 'u1', role } : undefined }),
    }),
  };
  return guard.canActivate(context as any);
}

describe('DisplayAdminController permissions', () => {
  it.each(HANDLERS)('lets a MANAGER and an ADMIN %s', (handler) => {
    expect(canActivate(handler, 'MANAGER')).toBe(true);
    expect(canActivate(handler, 'ADMIN')).toBe(true);
  });

  it.each(HANDLERS)('refuses a USER, a GUEST or nobody to %s', (handler) => {
    expect(canActivate(handler, 'USER')).toBe(false);
    expect(canActivate(handler, 'GUEST')).toBe(false);
    expect(canActivate(handler)).toBe(false);
  });
});
