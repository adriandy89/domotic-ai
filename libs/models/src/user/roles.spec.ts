import { mayManageAutomations } from './roles';

describe('mayManageAutomations', () => {
  it('lets MANAGER and ADMIN own automations', () => {
    expect(mayManageAutomations('MANAGER')).toBe(true);
    expect(mayManageAutomations('ADMIN')).toBe(true);
  });

  it.each(['USER', 'GUEST', 'admin', '', undefined, null])(
    'refuses %p (fails closed)',
    (role) => {
      expect(mayManageAutomations(role)).toBe(false);
    },
  );
});
