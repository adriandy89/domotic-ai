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

/** The acting user, as far as managing homes and devices goes. */
export interface ManagingUser {
  id: string;
  role: string;
  organization_id: string;
}

/**
 * The homes a user may manage (enable/disable, attributes): an ADMIN the
 * whole organization; any other role only the homes they belong to, so a
 * MANAGER cannot silence another home's alarms. Missing ids fail closed.
 */
export function manageableHomeWhere(user: ManagingUser): Prisma.HomeWhereInput {
  if (!user?.organization_id) {
    throw new Error('Organization is required to scope homes');
  }
  if (user.role === 'ADMIN') return { organization_id: user.organization_id };
  if (!user.id) throw new Error('User is required to scope homes');
  return {
    organization_id: user.organization_id,
    users: { some: { user_id: user.id } },
  };
}

/**
 * The devices a user may manage (enable/disable, learned commands): an ADMIN
 * the whole organization; any other role only devices in their homes.
 * Missing ids fail closed.
 */
export function manageableDeviceWhere(
  user: ManagingUser,
): Prisma.DeviceWhereInput {
  if (!user?.organization_id) {
    throw new Error('Organization is required to scope devices');
  }
  if (user.role === 'ADMIN') return { organization_id: user.organization_id };
  return memberDeviceWhere(user.organization_id, user.id);
}

/** An automation names a home or device the user may not use. */
export class AutomationScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutomationScopeError';
  }
}

/** The queries `assertAutomationScope` needs (a DbService or a fake). */
export interface AutomationScopeDb {
  userHome: {
    findFirst(args: {
      where: Prisma.UserHomeWhereInput;
      select: { home_id: true };
    }): Promise<unknown>;
  };
  device: { count(args: { where: Prisma.DeviceWhereInput }): Promise<number> };
}

/**
 * Whether a rule or schedule may be saved: its home is in the organization
 * and the user belongs to it, and every device it names (conditions, results,
 * actions) is in that home. Rules run as their home — mqtt-core publishes to
 * the home's devices — so without this anyone could automate another home's
 * lock. Throws AutomationScopeError; missing ids fail closed.
 */
export async function assertAutomationScope(
  db: AutomationScopeDb,
  scope: {
    organizationId: string;
    userId: string;
    homeId: string | undefined;
    deviceIds: (string | null | undefined)[];
  },
): Promise<void> {
  const { organizationId, userId, homeId } = scope;
  if (!organizationId || !userId || !homeId) {
    throw new AutomationScopeError(
      'Organization, user and home are required for an automation',
    );
  }
  const member = await db.userHome.findFirst({
    where: {
      user_id: userId,
      home_id: homeId,
      home: { organization_id: organizationId },
    },
    select: { home_id: true },
  });
  if (!member) {
    throw new AutomationScopeError(
      'Home not found or not accessible to this user',
    );
  }
  const ids = [
    ...new Set(scope.deviceIds.filter((id): id is string => Boolean(id))),
  ];
  if (ids.length === 0) return;
  const found = await db.device.count({
    where: {
      id: { in: ids },
      home_id: homeId,
      organization_id: organizationId,
    },
  });
  if (found !== ids.length) {
    throw new AutomationScopeError(
      'Every device of an automation must belong to its home',
    );
  }
}
