import { DbService } from '@app/db';
import {
  migrateLayout,
  planShapes,
  sceneModel,
  validateLayout,
  type HomeLayoutDoc,
  type Vec3,
} from '@app/home-layout';
import {
  DISPLAY_CONTRACT_VERSION,
  DISPLAY_PALETTE,
  deviceImageUrl,
  deviceView,
  viewDataKeys,
  type DisplayDevice,
  type DisplayRoom,
  type DisplaySnapshot,
} from '@app/models';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { displayRooms } from './display-rooms';
import type { DisplayPrincipal } from './display-token.service';

/** Enough for any real home (the layout caps placements at 300). */
export const MAX_DEVICES = 500;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A plan image the display can fetch: absolute (a bundled `/homes/…` path is
 * resolved against the web's public origin) and https (plain http only on
 * loopback, for local development). Anything else is dropped, never guessed.
 */
export function absoluteImageUrl(
  image: string | null | undefined,
  publicAppUrl: string | undefined,
): string | null {
  if (!image) return null;
  try {
    const url = publicAppUrl ? new URL(image, publicAppUrl) : new URL(image);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:') return url.href;
    if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url.href;
    return null;
  } catch {
    return null;
  }
}

/** JSON with sorted keys: the same data always hashes the same. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** A stored layout, if it is of this organization and still valid. */
function readLayout(
  row: { data: unknown; organization_id: string } | null,
  organizationId: string,
): HomeLayoutDoc | null {
  if (!row || row.organization_id !== organizationId) return null;
  const migrated = migrateLayout(row.data);
  if (!migrated.ok) return null;
  const checked = validateLayout(migrated.doc, { warnings: false });
  return checked.ok ? checked.doc : null;
}

/**
 * The render model of a display's home (contract v1): what the Rust app draws
 * without any domain logic of its own.
 */
@Injectable()
export class DisplaySnapshotService {
  private readonly logger = new Logger(DisplaySnapshotService.name);

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
  ) {}

  async build(display: DisplayPrincipal): Promise<DisplaySnapshot> {
    const where = {
      id: display.homeId,
      organization_id: display.organizationId,
    };
    const [home, layoutRow, devices] = await Promise.all([
      this.db.home.findFirst({
        where,
        select: {
          id: true,
          unique_id: true,
          name: true,
          timezone: true,
          image: true,
          connected: true,
        },
      }),
      this.db.homeLayout.findUnique({
        where: { home_id: display.homeId },
        select: { data: true, organization_id: true },
      }),
      this.db.device.findMany({
        where: {
          organization_id: display.organizationId,
          home_id: display.homeId,
          disabled: false,
        },
        orderBy: { name: 'asc' },
        take: MAX_DEVICES,
        select: {
          id: true,
          unique_id: true,
          name: true,
          protocol: true,
          category: true,
          online: true,
          x: true,
          y: true,
          show_on_map: true,
          attributes: true,
          sensorDataLasts: { select: { data: true, timestamp: true }, take: 1 },
        },
      }),
    ]);
    if (!home) throw new NotFoundException('Home not found');

    const doc = readLayout(layoutRow, display.organizationId);
    if (layoutRow && !doc) {
      this.logger.warn(
        `home ${display.homeId}: stored layout ignored (invalid)`,
      );
    }
    const drawn = doc && doc.rooms.length > 0 ? doc : null;
    const levels = drawn
      ? [...drawn.levels].sort((a, b) => a.elevation - b.elevation)
      : [];
    const elevation = new Map(levels.map((l) => [l.id, l.elevation]));
    const placements = new Map(
      (drawn?.devices ?? []).map((p) => [p.deviceId, p]),
    );
    const rooms = drawn
      ? displayRooms(drawn)
      : new Map<string, DisplayRoom | null>();
    const image = absoluteImageUrl(
      home.image,
      this.config.get<string>('PUBLIC_APP_URL'),
    );

    const body: Omit<DisplaySnapshot, 'revision' | 'generatedAt'> = {
      contract: DISPLAY_CONTRACT_VERSION,
      home: {
        id: home.id,
        uniqueId: home.unique_id,
        name: home.name,
        timezone: home.timezone ?? null,
        connected: home.connected === true,
      },
      display: {
        id: display.tokenId,
        name: display.name,
        language: display.language,
        allowControl: display.allowControl,
        allowCritical: display.allowCritical,
      },
      palette: DISPLAY_PALETTE,
      plan: {
        preferred: image ? 'image' : drawn ? 'layout' : 'none',
        image: image ? { url: image } : null,
        levels: drawn
          ? levels.map((l) => ({
              id: l.id,
              name: l.name,
              shapes: planShapes(drawn, l.id),
            }))
          : [],
      },
      scene: drawn ? sceneModel(drawn) : null,
      devices: devices.map((d): DisplayDevice => {
        const view = deviceView({
          protocol: d.protocol,
          attributes: d.attributes,
          category: d.category,
        });
        const keys = new Set(viewDataKeys(view));
        const last = d.sensorDataLasts[0];
        const data =
          last?.data &&
          typeof last.data === 'object' &&
          !Array.isArray(last.data)
            ? Object.fromEntries(
                Object.entries(last.data as Record<string, unknown>).filter(
                  ([k]) => keys.has(k),
                ),
              )
            : {};
        const placed = placements.get(d.id);
        const base = placed ? elevation.get(placed.levelId) : undefined;
        const position: Vec3 | null =
          placed && base !== undefined
            ? [
                placed.position[0],
                base + placed.position[1],
                placed.position[2],
              ]
            : null;
        return {
          id: d.id,
          uniqueId: d.unique_id,
          protocol: d.protocol,
          name: d.name,
          image: deviceImageUrl(d.protocol, d.attributes),
          room: rooms.get(d.id) ?? null,
          kind: view.kind,
          critical: view.critical,
          online: d.online !== false,
          pos2d: d.show_on_map ? { x: d.x ?? 0, y: d.y ?? 0 } : null,
          place3d:
            placed && position ? { levelId: placed.levelId, position } : null,
          primary: view.primary,
          controls: view.controls,
          readings: view.readings,
          data,
          updatedAt: last?.timestamp ? last.timestamp.toISOString() : null,
        };
      }),
    };

    const revision = crypto
      .createHash('sha256')
      .update(stableStringify(body))
      .digest('hex');
    return { ...body, revision, generatedAt: new Date().toISOString() };
  }
}
