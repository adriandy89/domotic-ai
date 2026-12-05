import { DbService } from '@app/db';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { EdgeSyncNotifier } from '../edge/edge-sync.notifier';

/** Who manages a home's displays (a session user). */
export interface DisplayManager {
  id: string;
  role: string;
  organization_id: string;
}

/** A display, as the display API knows it (`req.display`). */
export interface DisplayPrincipal {
  tokenId: string;
  name: string;
  homeId: string;
  homeUniqueId: string;
  organizationId: string;
  allowControl: boolean;
  allowCritical: boolean;
  /** UI language: its creator's, among those the display speaks. */
  language: string;
}

const PREFIX = 'dsp_';
/** `dsp_` + 32 bytes in base64url. Anything much longer is not a token. */
const MAX_TOKEN_LENGTH = 64;
/** Live displays per home: a wall of tablets, not a botnet. */
export const MAX_DISPLAYS_PER_HOME = 20;
const LANGUAGES = new Set(['en', 'es', 'fr']);
const TOUCH_THROTTLE_MS = 60_000;

/** What the admin list shows: never the hash. */
const LIST_SELECT = {
  id: true,
  name: true,
  token_prefix: true,
  allow_control: true,
  allow_critical: true,
  last_used_at: true,
  revoked_at: true,
  created_at: true,
} as const;

const AUTH_SELECT = {
  id: true,
  name: true,
  organization_id: true,
  revoked_at: true,
  allow_control: true,
  allow_critical: true,
  home: {
    select: {
      id: true,
      unique_id: true,
      organization_id: true,
      disabled: true,
    },
  },
  organization: { select: { is_active: true } },
  creator: { select: { language: true } },
} as const;

interface AuthRow {
  id: string;
  name: string;
  organization_id: string;
  revoked_at: Date | null;
  allow_control: boolean;
  allow_critical: boolean;
  home: {
    id: string;
    unique_id: string;
    organization_id: string;
    disabled: boolean | null;
  };
  organization: { is_active: boolean };
  creator: { language: string } | null;
}

/** A token may act while it is live, its home enabled, its org active. */
function usable(row: AuthRow | null): row is AuthRow {
  return (
    !!row &&
    !row.revoked_at &&
    row.home.disabled !== true &&
    row.organization.is_active &&
    row.home.organization_id === row.organization_id
  );
}

const sha256 = (raw: string) =>
  crypto.createHash('sha256').update(raw).digest('hex');

/**
 * Per-home display tokens (MCP token pattern): `dsp_` + 32 random bytes,
 * only the SHA-256 stored, the raw value returned once, soft revoke.
 * Creating or revoking one republishes the home's edge bundle (its list of
 * displays travels in it for hub mode).
 */
@Injectable()
export class DisplayTokenService {
  private readonly logger = new Logger(DisplayTokenService.name);
  private readonly lastTouch = new Map<string, number>();

  constructor(
    private readonly db: DbService,
    private readonly edgeSync: EdgeSyncNotifier,
  ) {}

  /** The home, if `manager` may manage it (ADMIN, or a member); else 404. */
  private async manageableHome(
    homeId: string,
    manager: DisplayManager,
  ): Promise<{ id: string }> {
    const home = await this.db.home.findFirst({
      where: {
        id: homeId,
        organization_id: manager.organization_id,
        ...(manager.role === 'ADMIN'
          ? {}
          : { users: { some: { user_id: manager.id } } }),
      },
      select: { id: true },
    });
    if (!home) throw new NotFoundException('Home not found');
    return home;
  }

  async list(homeId: string, manager: DisplayManager) {
    await this.manageableHome(homeId, manager);
    return this.db.displayToken.findMany({
      where: { home_id: homeId, organization_id: manager.organization_id },
      orderBy: { created_at: 'desc' },
      select: LIST_SELECT,
    });
  }

  async create(
    homeId: string,
    manager: DisplayManager,
    input: { name: string; allowControl?: boolean; allowCritical?: boolean },
  ) {
    await this.manageableHome(homeId, manager);
    const live = await this.db.displayToken.count({
      where: { home_id: homeId, revoked_at: null },
    });
    if (live >= MAX_DISPLAYS_PER_HOME) {
      throw new ConflictException(
        `A home may have at most ${MAX_DISPLAYS_PER_HOME} displays: revoke one first`,
      );
    }
    const token = PREFIX + crypto.randomBytes(32).toString('base64url');
    const display = await this.db.displayToken.create({
      data: {
        organization_id: manager.organization_id,
        home_id: homeId,
        name: input.name,
        token_hash: sha256(token),
        token_prefix: token.slice(0, 12),
        allow_control: input.allowControl ?? true,
        allow_critical: input.allowCritical ?? true,
        created_by: manager.id,
      },
      select: LIST_SELECT,
    });
    this.logger.log(
      `display token created id=${display.id} home=${homeId} by=${manager.id}`,
    );
    await this.syncEdge(homeId);
    return { token, display };
  }

  async revoke(homeId: string, displayId: string, manager: DisplayManager) {
    await this.manageableHome(homeId, manager);
    const updated = await this.db.displayToken.updateMany({
      where: {
        id: displayId,
        home_id: homeId,
        organization_id: manager.organization_id,
        revoked_at: null,
      },
      data: { revoked_at: new Date() },
    });
    if (updated.count === 0) throw new NotFoundException('Display not found');
    this.logger.log(
      `display token revoked id=${displayId} home=${homeId} by=${manager.id}`,
    );
    await this.syncEdge(homeId);
  }

  /** The display a raw bearer token stands for, or null. Never throws on input. */
  async authenticate(raw: string): Promise<DisplayPrincipal | null> {
    if (
      typeof raw !== 'string' ||
      !raw.startsWith(PREFIX) ||
      raw.length > MAX_TOKEN_LENGTH
    )
      return null;
    const row = (await this.db.displayToken.findUnique({
      where: { token_hash: sha256(raw) },
      select: AUTH_SELECT,
    })) as AuthRow | null;
    if (!usable(row)) return null;
    const language = row.creator?.language ?? 'en';
    return {
      tokenId: row.id,
      name: row.name,
      homeId: row.home.id,
      homeUniqueId: row.home.unique_id,
      organizationId: row.organization_id,
      allowControl: row.allow_control,
      allowCritical: row.allow_critical,
      language: LANGUAGES.has(language) ? language : 'en',
    };
  }

  /**
   * Whether a token may still act (checked by long-lived streams). Throws
   * when it cannot tell: `sessionRevoked$` counts that as revoked.
   */
  async stillValid(tokenId: string): Promise<boolean> {
    const row = (await this.db.displayToken.findUnique({
      where: { id: tokenId },
      select: AUTH_SELECT,
    })) as AuthRow | null;
    return usable(row);
  }

  /** Best-effort, at most once a minute per token. */
  async touchLastUsed(tokenId: string): Promise<void> {
    const now = Date.now();
    const last = this.lastTouch.get(tokenId);
    if (last && now - last < TOUCH_THROTTLE_MS) return;
    if (this.lastTouch.size > 10_000) this.lastTouch.clear();
    this.lastTouch.set(tokenId, now);
    try {
      await this.db.displayToken.update({
        where: { id: tokenId },
        data: { last_used_at: new Date() },
      });
    } catch (err) {
      this.logger.warn(
        `failed to touch last_used_at for display=${tokenId}: ${(err as Error).message}`,
      );
    }
  }

  /** The edge bundle lists the home's displays: republish it (best-effort). */
  private async syncEdge(homeId: string): Promise<void> {
    try {
      await this.edgeSync.notifyByHomeId(homeId);
    } catch (err) {
      this.logger.warn(
        `edge bundle republish failed for home=${homeId}: ${(err as Error).message}`,
      );
    }
  }
}
