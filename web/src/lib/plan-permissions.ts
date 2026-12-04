/**
 * What a role may change on a home's floor plan, mirroring the API:
 * `PUT /devices/position/:id` needs MANAGER and `PUT /homes/:id` (the plan
 * image) needs ADMIN; ADMIN passes every role check. Unknown or missing
 * roles get nothing.
 */
export interface PlanPermissions {
  /** Place, move and remove devices. */
  canEditPlan: boolean;
  /** Choose the plan image. */
  canChangeImage: boolean;
}

export function planPermissions(
  role: string | null | undefined,
): PlanPermissions {
  return {
    canEditPlan: role === 'ADMIN' || role === 'MANAGER',
    canChangeImage: role === 'ADMIN',
  };
}
