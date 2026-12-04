import { describe, expect, it } from 'vitest';
import { planPermissions } from './plan-permissions';

describe('planPermissions', () => {
  it('lets an admin edit the plan and change its image', () => {
    expect(planPermissions('ADMIN')).toEqual({
      canEditPlan: true,
      canChangeImage: true,
    });
  });

  it('lets a manager edit the plan but not change its image', () => {
    expect(planPermissions('MANAGER')).toEqual({
      canEditPlan: true,
      canChangeImage: false,
    });
  });

  it.each(['USER', 'GUEST'])('gives %s a read-only plan', (role) => {
    expect(planPermissions(role)).toEqual({
      canEditPlan: false,
      canChangeImage: false,
    });
  });

  it.each([undefined, null, '', 'admin', 'SUPERADMIN'])(
    'fails closed for %j',
    (role) => {
      expect(planPermissions(role)).toEqual({
        canEditPlan: false,
        canChangeImage: false,
      });
    },
  );
});
