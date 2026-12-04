import { automationRoleError, canManageAutomations } from './role-guard';

describe('automation role guard', () => {
  it.each(['MANAGER', 'ADMIN'])('lets a %s manage automations', (role) => {
    expect(canManageAutomations(role)).toBe(true);
    expect(automationRoleError(role)).toBeNull();
  });

  it.each(['USER', 'GUEST', undefined, null, 'manager'])(
    'refuses %p (fails closed)',
    (role) => {
      expect(canManageAutomations(role)).toBe(false);
      expect(automationRoleError(role)).toMatchObject({ success: false });
    },
  );
});
