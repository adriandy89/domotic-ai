import type { Prisma } from 'generated/prisma/client';

/**
 * The devices a user may act on (commands, plan position): the user's
 * organization AND a home the user belongs to (CLAUDE.md rule 4). Every role,
 * ADMIN included — an admin adds themselves to a home to control it, as with
 * Alexa and the AI tools. Missing ids fail closed.
 */
export function memberDeviceWhere(
  organizationId: string,
  userId: string,
): Prisma.DeviceWhereInput {
  if (!organizationId || !userId) {
    throw new Error('Organization and user are required to scope devices');
  }
  return {
    organization_id: organizationId,
    home: { users: { some: { user_id: userId } } },
  };
}
