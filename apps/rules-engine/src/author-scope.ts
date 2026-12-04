/**
 * Rules and schedules act as their author (rules-engine publishes their
 * commands to the home). They run only while the author is active and still a
 * member of that home: disabling or removing someone stops what they set up.
 */
export interface AutomationAuthor {
  is_active: boolean;
  homes: { home_id: string }[];
}

/** Select for {@link authorMayRun} (Prisma `user` relation). */
export const AUTHOR_SELECT = {
  is_active: true,
  homes: { select: { home_id: true } },
} as const;

export function authorMayRun(
  homeId: string | null | undefined,
  author: AutomationAuthor | null | undefined,
): boolean {
  if (!homeId || !author?.is_active) return false;
  return author.homes.some((h) => h.home_id === homeId);
}
