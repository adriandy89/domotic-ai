import { DbService, memberDeviceWhere } from '@app/db';
import type { ManagingUser } from '@app/db';
import { LIMITS, validateLayout } from '@app/home-layout';
import { REPLAY_MAX_HOURS } from '@app/models';
import type { LayoutReplay } from '@app/models';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

/** State changes sent at most: a busy home's day fits, a flood does not. */
export const REPLAY_MAX_EVENTS = 20_000;
/** Hourly readings sent at most (300 devices × 24 h × 5 fields > this): the latest. */
export const REPLAY_MAX_READINGS = 20_000;
/** The readings the view shows: lenses, lights and covers. */
export const REPLAY_FIELDS = [
  'temperature',
  'humidity',
  'power',
  'brightness',
  'position',
] as const;

const HOUR_MS = 3_600_000;

/**
 * The replay of the 3D view: what the devices placed in a home's layout did
 * over the last hours. State changes come from the logbook
 * (device_state_events, written on every change at ingestion): the state at
 * `from` is each property's first `prev`, or its live value when it did not
 * change. Readings come from the hourly averages (sensor_field_hourly).
 */
@Injectable()
export class HomeLayoutReplayService {
  private readonly logger = new Logger(HomeLayoutReplayService.name);

  constructor(private readonly db: DbService) {}

  async replay(
    homeId: string,
    user: ManagingUser,
    hours: number,
    now = new Date(),
  ): Promise<LayoutReplay> {
    if (!Number.isInteger(hours) || hours < 1 || hours > REPLAY_MAX_HOURS) {
      throw new BadRequestException(
        `hours must be an integer from 1 to ${REPLAY_MAX_HOURS}`,
      );
    }
    if (!homeId || !user?.id || !user?.organization_id) {
      throw new NotFoundException('Home not found');
    }
    const organization_id = user.organization_id;
    const member = await this.db.userHome.findFirst({
      where: { user_id: user.id, home_id: homeId, home: { organization_id } },
      select: { home_id: true },
    });
    if (!member) throw new NotFoundException('Home not found');

    const from = new Date(now.getTime() - hours * HOUR_MS);
    const empty: LayoutReplay = {
      from: from.toISOString(),
      to: now.toISOString(),
      deviceIds: [],
      events: [],
      hourly: [],
      truncated: false,
    };

    const row = await this.db.homeLayout.findUnique({
      where: { home_id: homeId },
      select: { data: true, organization_id: true },
    });
    // Defense in depth: the row must be of the user's organization too.
    if (!row || row.organization_id !== organization_id) return empty;
    const check = validateLayout(row.data, { warnings: false });
    if (!check.ok) {
      this.logger.warn(`Stored layout of home ${homeId} does not validate`);
      return empty;
    }
    const placed = [...new Set(check.doc.devices.map((p) => p.deviceId))].slice(
      0,
      LIMITS.devices,
    );
    if (placed.length === 0) return empty;

    // Only the user's devices of this home: a placement of anything else
    // (another home's, a deleted or disabled device) replays nothing.
    const visible = await this.db.device.findMany({
      where: {
        ...memberDeviceWhere(organization_id, user.id),
        home_id: homeId,
        id: { in: placed },
        disabled: false,
      },
      select: { id: true },
    });
    const allowed = new Set(visible.map((d) => d.id));
    const deviceIds = placed.filter((id) => allowed.has(id));
    if (deviceIds.length === 0) return empty;

    const [events, hourly] = await Promise.all([
      this.db.deviceStateEvent.findMany({
        where: {
          device_id: { in: deviceIds },
          timestamp: { gte: from, lte: now },
        },
        orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
        take: REPLAY_MAX_EVENTS + 1,
        select: {
          device_id: true,
          property: true,
          prev_value: true,
          value: true,
          timestamp: true,
        },
      }),
      this.db.sensorFieldHourly.findMany({
        where: {
          device_id: { in: deviceIds },
          field: { in: [...REPLAY_FIELDS] },
          bucket: {
            gte: new Date(Math.floor(from.getTime() / HOUR_MS) * HOUR_MS),
            lte: now,
          },
          value_avg: { not: null },
        },
        // Newest first, so a cut drops the oldest hours, not the latest.
        orderBy: [{ bucket: 'desc' }],
        take: REPLAY_MAX_READINGS + 1,
        select: { device_id: true, field: true, bucket: true, value_avg: true },
      }),
    ]);

    return {
      ...empty,
      deviceIds,
      events: events.slice(0, REPLAY_MAX_EVENTS).map((e) => ({
        deviceId: e.device_id,
        property: e.property,
        value: e.value,
        prev: e.prev_value,
        at: e.timestamp.toISOString(),
      })),
      hourly: hourly
        .slice(0, REPLAY_MAX_READINGS)
        .reverse()
        .flatMap((r) =>
          r.value_avg === null || !Number.isFinite(r.value_avg)
            ? []
            : [
                {
                  deviceId: r.device_id,
                  field: r.field,
                  at: r.bucket.toISOString(),
                  value: r.value_avg,
                },
              ],
        ),
      truncated:
        events.length > REPLAY_MAX_EVENTS ||
        hourly.length > REPLAY_MAX_READINGS,
    };
  }
}
