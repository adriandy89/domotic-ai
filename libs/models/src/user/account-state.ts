/**
 * Whether an account may act now: sign in, keep a session, use a bearer
 * token (MCP, Alexa, xiaozhi), chat with the AI or have its automations run.
 * The user is active, their organization is active and the user has not
 * expired. Every channel applies the same rule; missing data fails closed.
 */
export interface AccountState {
  is_active: boolean;
  expiration_time: Date | null;
  organization: { is_active: boolean } | null;
}

/** Prisma `select` for {@link isAccountUsable} on a user. */
export const ACCOUNT_STATE_SELECT = {
  is_active: true,
  expiration_time: true,
  organization: { select: { is_active: true } },
} as const;

export function isAccountUsable(
  user: AccountState | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!user?.is_active || !user.organization?.is_active) return false;
  if (user.expiration_time && user.expiration_time.getTime() <= now.getTime())
    return false;
  return true;
}
