import { Injectable, Logger } from '@nestjs/common';

import { DbService, assertAutomationScope } from '@app/db';
import { NatsClientService } from '@app/nats-client';
import { Prisma } from 'generated/prisma/client';
import {
  CreateScheduleDto,
  ICreateScheduleAction,
  SchedulePageMetaDto,
  SchedulePageOptionsDto,
  SCHEDULES_PATTERNS,
  UpdateScheduleDto,
} from '@app/models';
import { EdgeSyncNotifier } from '../edge/edge-sync.notifier';

@Injectable()
export class ScheduleService {
  private readonly logger = new Logger(ScheduleService.name);

  selectSchedule: Prisma.ScheduleSelect = {
    id: true,
    name: true,
    active: true,
    date: true,
    frequency: true,
    days: true,
    run_offline: true,
    channel: true,
    home_id: true,
    user_id: true,
    created_at: true,
    updated_at: true,
  };

  private selectForExecutor: Prisma.ScheduleSelect = {
    id: true,
    active: true,
    date: true,
    frequency: true,
    days: true,
    // The home timezone travels with the payload so the executor anchors the
    // recurring cron to the home's local wall time (DST-stable).
    home: { select: { timezone: true } },
  };

  constructor(
    private dbService: DbService,
    private natsClient: NatsClientService,
    private readonly edgeSync: EdgeSyncNotifier,
  ) {}

  private async emitUpsert(id: string): Promise<void> {
    try {
      const payload = await this.dbService.schedule.findUnique({
        where: { id },
        select: this.selectForExecutor,
      });
      if (!payload) return;
      await this.natsClient.emit(SCHEDULES_PATTERNS.UPSERT, payload);
    } catch (error: any) {
      this.logger.error(
        `Failed to emit ${SCHEDULES_PATTERNS.UPSERT} for ${id}`,
        error,
      );
    }
  }

  private async emitDelete(id: string): Promise<void> {
    try {
      await this.natsClient.emit(SCHEDULES_PATTERNS.DELETE, { id });
    } catch (error: any) {
      this.logger.error(
        `Failed to emit ${SCHEDULES_PATTERNS.DELETE} for ${id}`,
        error,
      );
    }
  }

  private sanitizeActions(actions?: ICreateScheduleAction[]) {
    return (
      actions?.map((action) => ({
        ...action,
        device_id:
          action.device_id === '' || action.device_id === undefined
            ? null
            : action.device_id,
      })) ?? []
    );
  }

  /**
   * The schedule's home must be one the user belongs to, and its actions'
   * devices must be in that home: schedules run as the home. Throws
   * AutomationScopeError.
   */
  private assertScope(
    organization_id: string,
    user_id: string,
    home_id: string | null | undefined,
    actions: { device_id?: string | null }[],
  ) {
    return assertAutomationScope(this.dbService, {
      organizationId: organization_id,
      userId: user_id,
      homeId: home_id ?? undefined,
      deviceIds: actions.map((a) => a.device_id),
    });
  }

  async createSchedule(
    createScheduleDto: CreateScheduleDto,
    user_id: string,
    organization_id: string,
  ) {
    const { actions, home_id, date, ...scheduleData } = createScheduleDto;
    const sanitizedActions = this.sanitizeActions(actions);
    await this.assertScope(organization_id, user_id, home_id, sanitizedActions);

    const created = await this.dbService.schedule.create({
      data: {
        ...scheduleData,
        date: date ? new Date(date) : null,
        home: { connect: { id: home_id } },
        user: { connect: { id: user_id } },
        actions: {
          createMany: {
            data: sanitizedActions.map((a) => ({
              attribute: a.attribute,
              data: a.data as Prisma.InputJsonValue,
              device_id: a.device_id ?? null,
            })),
          },
        },
      },
      select: this.selectSchedule,
    });
    await this.emitUpsert(created.id);
    await this.edgeSync.notifyByHomeId(home_id);
    return created;
  }

  async updateSchedule(
    id: string,
    updateScheduleDto: UpdateScheduleDto,
    user_id: string,
    organization_id: string,
  ) {
    const { actions, home_id, date, ...scheduleData } = updateScheduleDto;
    const sanitizedActions = this.sanitizeActions(actions);
    // The actions sent replace the schedule's (deleteMany below).
    const homeId =
      home_id ??
      (
        await this.dbService.schedule.findUnique({
          where: { id },
          select: { home_id: true },
        })
      )?.home_id;
    await this.assertScope(organization_id, user_id, homeId, sanitizedActions);

    const existingActions = sanitizedActions.filter((a) => a?.id !== undefined);
    const newActions = sanitizedActions.filter((a) => a.id === undefined);

    const updated = await this.dbService.schedule.update({
      where: { id },
      data: {
        ...scheduleData,
        ...(date !== undefined ? { date: date ? new Date(date) : null } : {}),
        ...(home_id ? { home: { connect: { id: home_id } } } : {}),
        actions: {
          deleteMany: {
            id: { notIn: existingActions.map((a) => a.id!) },
          },
          updateMany: existingActions.map((a) => ({
            where: { id: a.id },
            data: {
              attribute: a.attribute,
              data: a.data as Prisma.InputJsonValue,
              device_id: a.device_id ?? null,
            },
          })),
          createMany: {
            data: newActions.map((a) => ({
              attribute: a.attribute,
              data: a.data as Prisma.InputJsonValue,
              device_id: a.device_id ?? null,
            })),
          },
        },
      },
      select: this.selectSchedule,
    });
    await this.emitUpsert(updated.id);
    if (updated.home_id) await this.edgeSync.notifyByHomeId(updated.home_id);
    return updated;
  }

  async findAllByCurrentUser(user_id: string) {
    return await this.dbService.schedule.findMany({
      select: { ...this.selectSchedule, _count: true },
      where: { user_id },
    });
  }

  async findAll(optionsDto: SchedulePageOptionsDto, user_id: string) {
    const { search, take, page, orderBy, sortOrder } = optionsDto;
    const skip = (page - 1) * take;

    const where: Prisma.ScheduleWhereInput = search
      ? { OR: [{ name: { contains: search, mode: 'insensitive' } }] }
      : {};
    where.user_id = user_id;

    const [itemCount, schedules] = await this.dbService.$transaction([
      this.dbService.schedule.count({ where }),
      this.dbService.schedule.findMany({
        skip,
        take,
        select: {
          ...this.selectSchedule,
          home: { select: { name: true } },
          _count: true,
        },
        where,
        orderBy: orderBy ? { [orderBy]: sortOrder } : undefined,
      }),
    ]);

    const meta = new SchedulePageMetaDto({
      itemCount,
      pageOptions: optionsDto,
    });
    return { data: schedules, meta };
  }

  async getScheduleById(id: string, user_id: string) {
    return await this.dbService.schedule.findUnique({
      where: { id, user_id },
      select: {
        id: true,
        name: true,
        active: true,
        date: true,
        frequency: true,
        days: true,
        run_offline: true,
        channel: true,
        user_id: true,
        user: {
          select: {
            id: true,
            organization_id: true,
            phone: true,
            name: true,
          },
        },
        actions: {
          select: {
            id: true,
            device_id: true,
            attribute: true,
            data: true,
          },
        },
        home_id: true,
        home: { select: { name: true } },
        created_at: true,
        updated_at: true,
      },
    });
  }

  async delete(id: string, user_id: string) {
    const existing = await this.dbService.schedule.delete({
      where: { id, user_id },
      select: { home_id: true },
    });
    await this.emitDelete(id);
    if (existing.home_id) await this.edgeSync.notifyByHomeId(existing.home_id);
    return { ok: true };
  }

  async toggle(id: string, scheduleDTO: { active: boolean }, user_id: string) {
    const updated = await this.dbService.schedule.update({
      where: { id, user_id },
      data: scheduleDTO,
      select: { ...this.selectSchedule },
    });
    await this.emitUpsert(updated.id);
    if (updated.home_id) await this.edgeSync.notifyByHomeId(updated.home_id);
    return updated;
  }
}
