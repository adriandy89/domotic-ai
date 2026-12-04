/**
 * What each role may do, shared by REST, the AI channels and the rules
 * engine so they agree. Roles: GUEST < USER < MANAGER < ADMIN. Unknown or
 * missing roles may do nothing (fail closed).
 */

/**
 * Create, change and delete rules and schedules — and own running ones: an
 * automation only runs while its author still holds one of these roles.
 */
export function mayManageAutomations(role: unknown): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}
