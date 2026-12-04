import { describe, expect, it } from 'vitest';
import { devicePermissions } from './device-permissions';

describe('devicePermissions', () => {
  it.each(['ADMIN', 'MANAGER'])('lets %s control and manage', (role) => {
    expect(devicePermissions(role)).toEqual({
      canControl: true,
      canManage: true,
    });
  });

  it('lets a USER control but not manage IR commands', () => {
    expect(devicePermissions('USER')).toEqual({
      canControl: true,
      canManage: false,
    });
  });

  it.each(['GUEST', undefined, null, '', 'user', 'OWNER'])(
    'leaves %j read-only',
    (role) => {
      expect(devicePermissions(role)).toEqual({
        canControl: false,
        canManage: false,
      });
    },
  );
});
