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

/**
 * Switch devices (lights, plugs, climate, IR…) in the homes one belongs to,
 * on every channel: REST, AI chat, Telegram, MCP, xiaozhi and Alexa. GUEST
 * only views. Locks and sirens additionally need mayRunCriticalActions.
 */
export function mayControlDevices(role: unknown): boolean {
  return role === 'USER' || role === 'MANAGER' || role === 'ADMIN';
}

/**
 * Change a home's 3D layout (rooms, walls, furniture, device placement) on
 * every channel: REST and the design assistant. Like the 2D plan, it needs
 * MANAGER; viewing it only needs to belong to the home.
 */
export function mayEditLayout(role: unknown): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}
