/* eslint-disable @typescript-eslint/no-unused-vars */
import { Injectable, InternalServerErrorException } from '@nestjs/common';

import { DbService, assertAutomationScope } from '@app/db';
import { Prisma } from 'generated/prisma/client';
import {
  CreateRuleDto,
  ICreateCondition,
  ICreateResult,
  RulePageMetaDto,
  RulePageOptionsDto,
  UpdateRuleDto,
} from '@app/models';
import { EdgeSyncNotifier } from '../edge/edge-sync.notifier';

@Injectable()
export class RuleService {
  selectRules: Prisma.RuleSelect = {
    id: true,
    name: true,
    description: true,
    active: true,
    all: true,
    interval: true,
    type: true,
    home_id: true,
    timestamp: true,
    updated_at: true,
    run_offline: true,
    window_active: true,
    window_days: true,
    window_all_day: true,
    window_start: true,
    window_end: true,
  };

  constructor(
    private dbService: DbService,
    private readonly edgeSync: EdgeSyncNotifier,
    // private readonly cacheService: CacheService,
    // private readonly natsClient: NatsClientService,
  ) {}

  /**
   * The rule's home must be one the user belongs to, and its devices must be
   * in that home: rules run as the home. Throws AutomationScopeError.
   */
  private assertScope(
    organization_id: string,
    user_id: string,
    home_id: string | null | undefined,
    devices: { device_id?: string | null }[],
  ) {
    return assertAutomationScope(this.dbService, {
      organizationId: organization_id,
      userId: user_id,
      homeId: home_id ?? undefined,
      deviceIds: devices.map((d) => d.device_id),
    });
  }

  async createRule(
    createRuleDto: CreateRuleDto,
    user_id: string,
    organization_id: string,
  ) {
    const { conditions, results, home_id, ...ruleData } = createRuleDto;

    // Sanitize results: convert empty string device_id to null for NOTIFICATION type
    const sanitizedResults =
      results?.map((result) => ({
        ...result,
        device_id:
          result.device_id === '' || result.device_id === undefined
            ? null
            : result.device_id,
      })) || [];

    await this.assertScope(organization_id, user_id, home_id, [
      ...(conditions ?? []),
      ...sanitizedResults,
    ]);

    try {
      const rule = await this.dbService.rule.create({
        data: {
          ...ruleData,
          home: {
            connect: { id: home_id },
          },
          user: {
            connect: { id: user_id },
          },
          conditions: {
            createMany: {
              data: conditions,
            },
          },
          results: {
            createMany: {
              data: sanitizedResults,
            },
          },
        },
        select: this.selectRules,
      });
      await this.edgeSync.notifyByHomeId(home_id);
      return rule;
    } catch (error: any) {
      // Don't swallow: a silent `undefined` return makes the client believe the
      // rule was created when it wasn't. Surface it as a 500.
      throw new InternalServerErrorException(
        `Error creating rule: ${error?.message ?? error}`,
      );
    }
  }

  async updateRule(
    id: string,
    updateRuleDto: UpdateRuleDto,
    user_id: string,
    organization_id: string,
  ) {
    const { conditions, results, home_id, ...ruleData } = updateRuleDto;

    // Sanitize results: convert empty string device_id to null for NOTIFICATION type
    const sanitizedResults =
      results?.map((result) => ({
        ...result,
        device_id:
          result.device_id === '' || result.device_id === undefined
            ? null
            : result.device_id,
      })) || [];

    // The conditions and results sent replace the rule's (deleteMany below).
    const homeId =
      home_id ??
      (
        await this.dbService.rule.findUnique({
          where: { id },
          select: { home_id: true },
        })
      )?.home_id;
    await this.assertScope(organization_id, user_id, homeId, [
      ...(conditions ?? []),
      ...sanitizedResults,
    ]);

    const filteredConditions: ICreateCondition[] =
      conditions?.filter((action) => action?.id !== undefined) || [];
    const newConditions =
      conditions?.filter((action) => action.id === undefined) || [];
    const filteredResults = sanitizedResults.filter(
      (action) => action.id !== undefined,
    );
    const newResults = sanitizedResults.filter(
      (action) => action.id === undefined,
    );
    const rule = await this.dbService.rule.update({
      where: { id },
      data: {
        ...ruleData,
        home: {
          connect: { id: home_id },
        },
        conditions: {
          deleteMany: {
            id: {
              notIn: filteredConditions.map((action) => action.id!),
            },
          },
          updateMany: filteredConditions.map((action) => ({
            where: { id: action.id },
            data: action,
          })),
          createMany: {
            data: newConditions,
          },
        },
        results: {
          deleteMany: {
            id: {
              notIn: filteredResults.map((action) => action.id!),
            },
          },
          updateMany: filteredResults.map((action) => ({
            where: { id: action.id },
            data: action,
          })),
          createMany: {
            data: newResults,
          },
        },
      },
      select: this.selectRules,
    });
    if (rule.home_id) await this.edgeSync.notifyByHomeId(rule.home_id);
    return rule;
  }

  async findAllByCurrentUser(user_id: string) {
    const rules = await this.dbService.rule.findMany({
      select: {
        ...this.selectRules,
        _count: true,
        // Operations only, so the UI can flag "care" rules (absence operators).
        conditions: { select: { operation: true } },
        // Result `data` lets the UI flag care rules that notify external
        // caregivers (e.g. the low-battery care template, whose LT op is not an
        // absence op but which carries `data.recipients`).
        results: { select: { data: true } },
      },
      where: {
        user_id,
      },
    });
    return rules;
  }

  async findAll(optionsDto: RulePageOptionsDto, user_id: string) {
    const { search, take, page, orderBy, sortOrder } = optionsDto;
    const skip = (page - 1) * take;

    const where: Prisma.RuleWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    where.user_id = user_id;

    const [itemCount, rules] = await this.dbService.$transaction([
      this.dbService.rule.count({ where }),
      this.dbService.rule.findMany({
        skip,
        take,
        select: {
          ...this.selectRules,
          home: {
            select: {
              name: true,
            },
          },
          _count: true,
        },
        where,
        orderBy: orderBy ? { [orderBy]: sortOrder } : undefined,
      }),
    ]);

    const rulePaginatedMeta = new RulePageMetaDto({
      itemCount,
      pageOptions: optionsDto,
    });
    return { data: rules, meta: rulePaginatedMeta };
  }

  async getRuleById(id: string, user_id: string) {
    return await this.dbService.rule.findUnique({
      where: {
        id,
        user_id,
      },
      select: {
        id: true,
        name: true,
        description: true,
        active: true,
        all: true,
        type: true,
        run_offline: true,
        window_active: true,
        window_days: true,
        window_all_day: true,
        window_start: true,
        window_end: true,
        user_id: true,
        user: {
          select: {
            id: true,
            organization_id: true,
            phone: true,
            name: true,
          },
        },
        interval: true,
        timestamp: true,
        conditions: {
          select: {
            id: true,
            device_id: true,
            attribute: true,
            operation: true,
            data: true,
            trigger: true,
          },
        },
        results: {
          select: {
            id: true,
            device_id: true,
            event: true,
            attribute: true,
            data: true,
            type: true,
            channel: true,
            resend_after: true,
          },
        },
        home_id: true,
        home: {
          select: {
            name: true,
          },
        },
        created_at: true,
      },
    });
  }

  async delete(id: string, user_id: string) {
    try {
      const rule = await this.dbService.rule.delete({
        where: { id, user_id },
        select: { home_id: true },
      });
      await this.edgeSync.notifyByHomeId(rule.home_id);
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  async toggle(id: string, ruleDTO: { active: boolean }, user_id: string) {
    try {
      const rule = await this.dbService.rule.update({
        where: { id, user_id },
        data: ruleDTO,
        select: {
          ...this.selectRules,
        },
      });
      if (rule.home_id) await this.edgeSync.notifyByHomeId(rule.home_id);
      return rule;
    } catch (error: any) {
      throw new Error(error);
    }
  }
}
