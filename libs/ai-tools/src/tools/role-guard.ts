/**
 * Role checks for the AI channels (chat, Telegram, MCP, xiaozhi), which act
 * as the signed-in user: they follow what REST allows that role. The role
 * comes from the request context; a missing or unknown role fails closed.
 */
export function canManageAutomations(role: unknown): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}

/** REST reserves creating, toggling and deleting rules and schedules to MANAGER/ADMIN. */
export function automationRoleError(
  role: unknown,
): { success: false; error: string } | null {
  return canManageAutomations(role)
    ? null
    : {
        success: false,
        error:
          'Only a MANAGER or ADMIN can create, change or delete rules and schedules.',
      };
}
