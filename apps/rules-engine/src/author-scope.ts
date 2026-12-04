import {
  ACCOUNT_STATE_SELECT,
  AccountState,
  isAccountUsable,
} from '@app/models';

/**
 * Rules and schedules act as their author (rules-engine publishes their
 * commands to the home). They run only while the author's account may act
 * (active, organization active, not expired) and the author is still a member
 * of that home: disabling or removing someone stops what they set up.
 */
export interface AutomationAuthor extends AccountState {
  homes: { home_id: string }[];
}

/** Select for {@link authorMayRun} (Prisma `user` relation). */
export const AUTHOR_SELECT = {
  ...ACCOUNT_STATE_SELECT,
  homes: { select: { home_id: true } },
} as const;

export function authorMayRun(
  homeId: string | null | undefined,
  author: AutomationAuthor | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!homeId || !author || !isAccountUsable(author, now)) return false;
  return author.homes.some((h) => h.home_id === homeId);
}
