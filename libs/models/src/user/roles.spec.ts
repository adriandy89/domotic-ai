import {
  mayControlDevices,
  mayEditLayout,
  mayManageAutomations,
} from './roles';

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

describe('mayControlDevices', () => {
  it.each(['USER', 'MANAGER', 'ADMIN'])('lets %s switch devices', (role) => {
    expect(mayControlDevices(role)).toBe(true);
  });

  it.each(['GUEST', 'user', '', undefined, null])(
    'leaves %p read-only (fails closed)',
    (role) => {
      expect(mayControlDevices(role)).toBe(false);
    },
  );
});

describe('mayEditLayout', () => {
  it('lets MANAGER and ADMIN edit a home layout', () => {
    expect(mayEditLayout('MANAGER')).toBe(true);
    expect(mayEditLayout('ADMIN')).toBe(true);
  });

  it.each(['USER', 'GUEST', 'manager', '', undefined, null])(
    'refuses %p (fails closed)',
    (role) => {
      expect(mayEditLayout(role)).toBe(false);
    },
  );
});
