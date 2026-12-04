import { DbService } from '@app/db';
import type { ManagingUser } from '@app/db';
import { validateLayout } from '@app/home-layout';
import { HOME_LAYOUT_SOURCES, mayEditLayout } from '@app/models';
import type { HomeLayoutSource } from '@app/models';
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

/** Saved versions kept per layout (spec: "restore Tuesday's version"). */
export const KEPT_REVISIONS = 20;

/** Thrown inside the save transaction to roll it back on a lost CAS. */
class LostRace extends Error {}

export interface HomeLayoutView {
  data: unknown;
  version: number;
  updated_at: Date;
}

/** A saved version in the history list (no document). */
export interface HomeLayoutRevisionSummary {
  version: number;
  source: string;
  created_at: Date;
  /** Who saved it, if still a user of the organization. */
  author: string | null;
}

/** A stored version: positive, and within the int4 column (as the DTO). */
const isVersion = (v: number) =>
  Number.isInteger(v) && v >= 1 && v <= 2_000_000_000;

/**
 * The 3D layout of a home (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md).
 *
 * - Reading needs membership of the home, within the user's organization.
 *   Anything else is "not found" (404), so a home's existence never leaks.
 * - Writing also needs MANAGER/ADMIN, a document `validateLayout` accepts,
 *   devices that belong to that very home, and the version the editor started
 *   from: an atomic compare-and-swap, 409 with the current version otherwise.
 * - Each save also keeps a revision (the last 20), in the same transaction:
 *   a lost compare-and-swap writes nothing at all.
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

  /**
   * MANAGER/ADMIN only (fail closed). Checked before membership: it depends
   * on the role alone, so it tells nothing about the home.
   */
  private assertMayEdit(user: ManagingUser) {
    if (!mayEditLayout(user?.role)) {
      throw new ForbiddenException('Only managers can change the layout');
    }
  }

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
    body: { data: unknown; baseVersion: number; source?: HomeLayoutSource },
  ): Promise<{ ok: true; version: number }> {
    this.assertMayEdit(user);
    const source = body.source ?? 'manual';
    // The DTO checks it too; other callers (the assistant) get no default.
    if (!(HOME_LAYOUT_SOURCES as readonly string[]).includes(source)) {
      throw new BadRequestException({
        code: 'INVALID_SOURCE',
        message: 'Unknown layout source',
      });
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
      const found = await this.db.device.findMany({
        where: { id: { in: deviceIds }, home_id: homeId, organization_id },
        select: { id: true },
      });
      const mine = new Set(found.map((d) => d.id));
      const foreign = deviceIds.filter((id) => !mine.has(id));
      if (foreign.length > 0) {
        // The ids are the caller's own (from its document): the editor drops
        // those placements (the device was deleted or moved) and saves again.
        throw new BadRequestException({
          code: 'FOREIGN_DEVICE',
          message: 'Every placed device must belong to this home',
          deviceIds: foreign,
        });
      }
    }

    const data = check.doc as unknown as Prisma.InputJsonValue;
    let version: number;
    try {
      version = await this.db.$transaction(async (tx) => {
        let layoutId: string;
        let saved: number;
        if (body.baseVersion === 0) {
          const row = await tx.homeLayout.create({
            data: {
              home_id: homeId,
              organization_id,
              schema_version: check.doc.schemaVersion,
              version: 1,
              data,
              updated_by: user.id,
            },
            select: { id: true, version: true },
          });
          layoutId = row.id;
          saved = row.version;
        } else {
          // Compare-and-swap: only the version the editor started from is
          // replaced, so two managers can never overwrite each other silently.
          const res = await tx.homeLayout.updateMany({
            where: {
              home_id: homeId,
              organization_id,
              version: body.baseVersion,
            },
            data: {
              data,
              schema_version: check.doc.schemaVersion,
              version: { increment: 1 },
              updated_by: user.id,
            },
          });
          if (res.count === 0) throw new LostRace();
          const row = await tx.homeLayout.findFirst({
            where: { home_id: homeId, organization_id },
            select: { id: true },
          });
          if (!row) throw new LostRace();
          layoutId = row.id;
          saved = body.baseVersion + 1;
        }
        await tx.homeLayoutRevision.create({
          data: {
            layout_id: layoutId,
            home_id: homeId,
            organization_id,
            version: saved,
            data,
            source,
            created_by: user.id,
          },
        });
        await tx.homeLayoutRevision.deleteMany({
          where: {
            layout_id: layoutId,
            version: { lte: saved - KEPT_REVISIONS },
          },
        });
        return saved;
      });
    } catch (error: unknown) {
      if (
        error instanceof LostRace ||
        (error as { code?: string })?.code === 'P2002'
      ) {
        throw await this.conflict(homeId);
      }
      throw error;
    }

    await this.notify(homeId, version);
    return { ok: true, version };
  }

  /**
   * The saved versions of a home's layout, newest first. MANAGER/ADMIN
   * members only: the history is part of the editor, and keeps what was
   * since taken off the plan (least privilege).
   */
  async revisions(
    homeId: string,
    user: ManagingUser,
  ): Promise<{ revisions: HomeLayoutRevisionSummary[] }> {
    this.assertMayEdit(user);
    await this.assertMember(homeId, user);
    const organization_id = user.organization_id;
    const rows = await this.db.homeLayoutRevision.findMany({
      where: { home_id: homeId, organization_id },
      orderBy: { version: 'desc' },
      take: KEPT_REVISIONS,
      select: {
        version: true,
        source: true,
        created_at: true,
        created_by: true,
      },
    });
    const ids = [
      ...new Set(rows.map((r) => r.created_by).filter((id) => id !== null)),
    ];
    const users = ids.length
      ? await this.db.user.findMany({
          where: { id: { in: ids }, organization_id },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      revisions: rows.map((r) => ({
        version: r.version,
        source: r.source,
        created_at: r.created_at,
        author: (r.created_by && names.get(r.created_by)) ?? null,
      })),
    };
  }

  /** One saved version with its document (MANAGER/ADMIN members). */
  async revision(
    homeId: string,
    user: ManagingUser,
    version: number,
  ): Promise<{ data: unknown; version: number; created_at: Date }> {
    this.assertMayEdit(user);
    if (!isVersion(version)) {
      throw new BadRequestException('A version is a positive integer');
    }
    await this.assertMember(homeId, user);
    const row = await this.db.homeLayoutRevision.findFirst({
      where: {
        home_id: homeId,
        organization_id: user.organization_id,
        version,
      },
      orderBy: { created_at: 'desc' },
      select: { data: true, version: true, created_at: true },
    });
    if (!row) throw new NotFoundException('No such version');
    return { data: row.data, version: row.version, created_at: row.created_at };
  }

  /**
   * Deletes a home's layout and its history (MANAGER/ADMIN member), only if
   * it is still the version the user saw: 409 otherwise. Members are told
   * with version 0.
   */
  async remove(
    homeId: string,
    user: ManagingUser,
    baseVersion: number,
  ): Promise<{ ok: true }> {
    this.assertMayEdit(user);
    if (!isVersion(baseVersion)) {
      throw new BadRequestException('baseVersion is a positive integer');
    }
    await this.assertMember(homeId, user);
    const res = await this.db.homeLayout.deleteMany({
      where: {
        home_id: homeId,
        organization_id: user.organization_id,
        version: baseVersion,
      },
    });
    if (res.count === 0) throw await this.conflict(homeId);
    await this.notify(homeId, 0);
    return { ok: true };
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
