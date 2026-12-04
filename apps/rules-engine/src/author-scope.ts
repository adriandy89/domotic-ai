import {
  ACCOUNT_STATE_SELECT,
  AccountState,
  isAccountUsable,
  mayManageAutomations,
} from '@app/models';

/**
 * Rules and schedules act as their author (rules-engine publishes their
 * commands to the home). They run only while the author's account may act
 * (active, organization active, not expired), the author still holds a role
 * that may own automations (MANAGER/ADMIN, as to create them) and is still a
 * member of that home: disabling, demoting or removing someone pauses what
 * they set up; restoring them resumes it.
 */
export interface AutomationAuthor extends AccountState {
  role: string;
  homes: { home_id: string }[];
}

/** Select for {@link authorMayRun} (Prisma `user` relation). */
export const AUTHOR_SELECT = {
  ...ACCOUNT_STATE_SELECT,
  role: true,
  homes: { select: { home_id: true } },
} as const;

export function authorMayRun(
  homeId: string | null | undefined,
  author: AutomationAuthor | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!homeId || !author || !isAccountUsable(author, now)) return false;
  if (!mayManageAutomations(author.role)) return false;
  return author.homes.some((h) => h.home_id === homeId);
}
