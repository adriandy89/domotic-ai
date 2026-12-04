import { DbService } from '@app/db';
import type { ManagingUser } from '@app/db';
import { validateLayout } from '@app/home-layout';
import { mayEditLayout } from '@app/models';
import { NatsClientService } from '@app/nats-client';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from 'generated/prisma/client';

/** NATS event (relayed over SSE) when a home's layout is saved. */
export const HOME_LAYOUT_UPDATED = 'home.layout.updated';

export interface HomeLayoutView {
  data: unknown;
  version: number;
  updated_at: Date;
}

/**
 * The 3D layout of a home (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md).
 *
 * - Reading needs membership of the home, within the user's organization.
 *   Anything else is "not found" (404), so a home's existence never leaks.
 * - Writing also needs MANAGER/ADMIN, a document `validateLayout` accepts,
 *   devices that belong to that very home, and the version the editor started
 *   from: an atomic compare-and-swap, 409 with the current version otherwise.
 * - A save tells the home's members (SSE), without the layout itself.
 * The layout body is never logged.
 */
@Injectable()
export class HomeLayoutService {
  private readonly logger = new Logger(HomeLayoutService.name);

  constructor(
    private readonly db: DbService,
    private readonly nats: NatsClientService,
  ) {}

  /** Throws 404 unless the user belongs to the home, in their organization. */
  private async assertMember(homeId: string, user: ManagingUser) {
    if (!homeId || !user?.id || !user?.organization_id) {
      throw new NotFoundException('Home not found');
    }
    const member = await this.db.userHome.findFirst({
      where: {
        user_id: user.id,
        home_id: homeId,
        home: { organization_id: user.organization_id },
      },
      select: { home_id: true },
    });
    if (!member) throw new NotFoundException('Home not found');
  }

  private async currentVersion(homeId: string): Promise<number> {
    const row = await this.db.homeLayout.findUnique({
      where: { home_id: homeId },
      select: { version: true },
    });
    return row?.version ?? 0;
  }

  private async conflict(homeId: string): Promise<ConflictException> {
    return new ConflictException({
      code: 'LAYOUT_CONFLICT',
      message: 'The layout was saved by someone else meanwhile',
      currentVersion: await this.currentVersion(homeId),
    });
  }

  async get(
    homeId: string,
    user: ManagingUser,
  ): Promise<{ layout: HomeLayoutView | null }> {
    await this.assertMember(homeId, user);
    const row = await this.db.homeLayout.findUnique({
      where: { home_id: homeId },
      select: {
        data: true,
        version: true,
        updated_at: true,
        organization_id: true,
      },
    });
    // Defense in depth: the row must be of the user's organization too.
    if (!row || row.organization_id !== user.organization_id) {
      return { layout: null };
    }
    return {
      layout: {
        data: row.data,
        version: row.version,
        updated_at: row.updated_at,
      },
    };
  }

  async put(
    homeId: string,
    user: ManagingUser,
    body: { data: unknown; baseVersion: number },
  ): Promise<{ ok: true; version: number }> {
    if (!mayEditLayout(user?.role)) {
      throw new ForbiddenException('Only managers can change the layout');
    }
    await this.assertMember(homeId, user);

    const check = validateLayout(body.data, { warnings: false });
    if (!check.ok) {
      throw new BadRequestException({
        code: 'INVALID_LAYOUT',
        message: 'The layout is not valid',
        errors: check.errors,
      });
    }

    const organization_id = user.organization_id;
    const deviceIds = [...new Set(check.doc.devices.map((d) => d.deviceId))];
    if (deviceIds.length > 0) {
      const found = await this.db.device.count({
        where: { id: { in: deviceIds }, home_id: homeId, organization_id },
      });
      if (found !== deviceIds.length) {
        throw new BadRequestException({
          code: 'FOREIGN_DEVICE',
          message: 'Every placed device must belong to this home',
        });
      }
    }

    const data = check.doc as unknown as Prisma.InputJsonValue;
    let version: number;
    if (body.baseVersion === 0) {
      try {
        const row = await this.db.homeLayout.create({
          data: {
            home_id: homeId,
            organization_id,
            schema_version: check.doc.schemaVersion,
            version: 1,
            data,
            updated_by: user.id,
          },
          select: { version: true },
        });
        version = row.version;
      } catch (error: unknown) {
        if ((error as { code?: string })?.code === 'P2002') {
          throw await this.conflict(homeId);
        }
        throw error;
      }
    } else {
      // Compare-and-swap: only the version the editor started from is
      // replaced, so two managers can never overwrite each other silently.
      const res = await this.db.homeLayout.updateMany({
        where: { home_id: homeId, organization_id, version: body.baseVersion },
        data: {
          data,
          schema_version: check.doc.schemaVersion,
          version: { increment: 1 },
          updated_by: user.id,
        },
      });
      if (res.count === 0) throw await this.conflict(homeId);
      version = body.baseVersion + 1;
    }

    await this.notify(homeId, version);
    return { ok: true, version };
  }

  /** Tells the home's members; a failed notification never undoes a save. */
  private async notify(homeId: string, version: number) {
    try {
      const members = await this.db.userHome.findMany({
        where: { home_id: homeId },
        select: { user_id: true },
      });
      await this.nats.emit(HOME_LAYOUT_UPDATED, {
        homeId,
        version,
        userIds: members.map((m) => m.user_id),
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Could not notify the layout update of home ${homeId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
