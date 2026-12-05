import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  CreateDeviceDto,
  UpdateDeviceDto,
  DevicePageMetaDto,
  DevicePageOptionsDto,
  CommandDeviceDto,
  CreateCommandDeviceDto,
  UpdateCommandNameDto,
  UpdatePositionDto,
  commandRefusal,
  getAdapter,
  mayControlDevices,
  mayRunCriticalActions,
} from '@app/models';
import {
  DbService,
  ManagingUser,
  manageableDeviceWhere,
  memberDeviceWhere,
} from '@app/db';
import { Prisma } from 'generated/prisma/client';
import { CacheService } from '@app/cache';
import { NatsClientService } from '@app/nats-client';
import { EdgeSyncNotifier } from '../edge/edge-sync.notifier';

@Injectable()
export class DeviceService {
  private readonly logger = new Logger(DeviceService.name);
  readonly prismaDeviceSelect: Prisma.DeviceSelect = {
    id: true,
    unique_id: true,
    name: true,
    description: true,
    category: true,
    protocol: true,
    disabled: true,
    online: true,
    created_at: true,
    updated_at: true,
    home_id: true,
    icon: true,
    model: true,
    show_on_map: true,
    x: true,
    y: true,
  };

  constructor(
    private dbService: DbService,
    private readonly natsClient: NatsClientService,
    private readonly cacheService: CacheService,
    private readonly edgeSync: EdgeSyncNotifier,
  ) {}

  /**
   * The edge bundle lists what the home's displays may command through the
   * hub (its enabled devices): republish it for every home a change touched.
   * Best-effort: the change stands even if the republish fails.
   */
  private async republishEdge(homeIds: (string | null | undefined)[]) {
    for (const id of new Set(homeIds.filter((h): h is string => !!h))) {
      try {
        await this.edgeSync.notifyByHomeId(id);
      } catch (e) {
        this.logger.warn(
          `edge bundle republish failed for home=${id}: ${(e as Error).message}`,
        );
      }
    }
  }

  async statisticsOrgDevices(organization_id: string) {
    const [countEnabledDevices, countDisabledDevices, organization] =
      await Promise.all([
        this.dbService.device.count({
          where: { organization_id, disabled: false },
        }),
        this.dbService.device.count({
          where: { organization_id, disabled: true },
        }),
        this.dbService.organization.findUnique({
          where: { id: organization_id },
          select: { max_devices: true },
        }),
      ]);
    const totalDevices =
      (countEnabledDevices ?? 0) + (countDisabledDevices ?? 0);
    return {
      totalDevices,
      enabledDevices: countEnabledDevices ?? 0,
      disabledDevices: countDisabledDevices ?? 0,
      maxDevices: organization?.max_devices ?? null,
    };
  }

  async verifyOrganizationDevicesAccess(
    devicesIds: string[],
    organization_id: string,
  ) {
    const totalDevices = await this.dbService.device.count({
      where: {
        id: {
          in: devicesIds,
        },
        organization_id,
      },
    });
    if (totalDevices !== devicesIds.length) {
      throw new Error('Device not found');
    }
    return { ok: true };
  }

  /** Every id is a device the user may manage (see manageableDeviceWhere). */
  private async assertManageableDevices(ids: string[], user: ManagingUser) {
    const unique = [...new Set(ids)];
    const found = await this.dbService.device.count({
      where: { id: { in: unique }, ...manageableDeviceWhere(user) },
    });
    if (found !== unique.length) throw new Error('Device not found');
  }

  async verifyLimitsOrganizationDevices(organization_id: string) {
    const organization = await this.dbService.organization.findUnique({
      where: {
        id: organization_id,
      },
      select: {
        max_devices: true,
      },
    });
    if (!organization) {
      throw new Error('Organization not found');
    }
    const totalDevices = await this.dbService.device.count({
      where: { organization_id },
    });
    if (totalDevices >= organization.max_devices)
      return { ok: false, message: 'Max devices limit reached' };
    return { ok: true };
  }

  /** A device may only be placed in a home of its own organization. */
  private async assertHomeInOrganization(
    home_id: string,
    organization_id: string,
  ) {
    const home = await this.dbService.home.findUnique({
      where: { id: home_id },
      select: { id: true, organization_id: true },
    });
    if (!home || home.organization_id !== organization_id) {
      throw new Error('Home not found in organization');
    }
  }

  async create(deviceDTO: CreateDeviceDto, organization_id: string) {
    const verifyLimits =
      await this.verifyLimitsOrganizationDevices(organization_id);
    if (!verifyLimits.ok) throw new BadRequestException(verifyLimits.message);

    if (deviceDTO.home_id) {
      await this.assertHomeInOrganization(deviceDTO.home_id, organization_id);
    }
    const created = await this.dbService.device.create({
      data: {
        ...deviceDTO,
        organization_id: organization_id,
      },
      select: {
        ...this.prismaDeviceSelect,
        home: { select: { unique_id: true } },
      },
    });
    await this.republishEdge([created.home_id]);
    // ! Update uniqueId - device cache
    if (!created.disabled) {
      // await this.cacheService.set(
      //   'h-device-uniqueid:' + created.unique_id,
      //   created.id,
      // );
      // if (created.home_id && created.home) {
      //   const redisKeyHomeIds = `h-home-id:${created.home_id}:devices-id`;
      //   await this.cacheService.sAdd(redisKeyHomeIds, created.id);
      //   const redisKeyHomeUniqueIds = `h-home-uniqueid:${created.home.unique_id}:devices-uniqueid`;
      //   await this.cacheService.sAdd(redisKeyHomeUniqueIds, created.unique_id);
      // }
    }
    return { ok: true, data: created };
  }

  async update(
    id: string,
    deviceDTO: UpdateDeviceDto,
    organization_id: string,
  ) {
    try {
      const verifyPermissions = await this.verifyOrganizationDevicesAccess(
        [id],
        organization_id,
      );
      if (!verifyPermissions.ok) {
        throw new Error('Access denied to update request devices');
      }
      if (deviceDTO.home_id) {
        await this.assertHomeInOrganization(deviceDTO.home_id, organization_id);
      }
      const data: Prisma.DeviceUpdateInput = {
        ...deviceDTO,
      };
      const previous = await this.dbService.device.findUnique({
        where: { id },
        select: {
          unique_id: true,
          disabled: true,
          id: true,
          home_id: true,
          home: { select: { unique_id: true } },
        },
      });
      const updated = await this.dbService.device.update({
        data,
        select: {
          ...this.prismaDeviceSelect,
          home: { select: { unique_id: true } },
        },
        where: { id },
      });
      // ? Update uniqueId - device cache
      if (previous && previous.unique_id !== updated.unique_id) {
        //   if (!previous.disabled) {
        //     await this.cacheService.del('h-device-uniqueid:' + previous.unique_id);
        //   }
        //   if (!updated.disabled) {
        //     await this.cacheService.set(
        //       'h-device-uniqueid:' + updated.unique_id,
        //       updated.id,
        //     );
        //   }
        // } else {
        //   if (previous && previous.disabled === false && updated.disabled === true) {
        //     await this.cacheService.del('h-device-uniqueid:' + previous.unique_id);
        //   }
        //   if (previous && previous.disabled === true && updated.disabled === false) {
        //     await this.cacheService.set(
        //       'h-device-uniqueid:' + updated.unique_id,
        //       updated.id,
        //     );
        //   }
      }
      await this.republishEdge([previous?.home_id, updated.home_id]);
      if (previous && previous.home_id !== updated.home_id) {
        // if (previous.home_id) {
        //   const redisKeyHomeIds = `h-home-id:${previous.home_id}:devices-id`;
        //   await this.cacheService.sRem(redisKeyHomeIds, previous.id);
        //   const redisKeyHomeUniqueIds = `h-home-uniqueid:${previous.home?.unique_id}:devices-uniqueid`;
        //   await this.cacheService.sRem(redisKeyHomeUniqueIds, previous.unique_id);
        // }
        // if (updated.home_id) {
        //   const redisKeyHomeIds = `h-home-id:${updated.home_id}:devices-id`;
        //   await this.cacheService.sAdd(redisKeyHomeIds, updated.id);
        //   const redisKeyHomeUniqueIds = `h-home-uniqueid:${updated.home?.unique_id}:devices-uniqueid`;
        //   await this.cacheService.sAdd(redisKeyHomeUniqueIds, updated.unique_id);
        // }
      }
      return { ok: true, data: updated };
    } catch (error: any) {
      if (error.code === 'P2025') throw new Error('role not found');
      throw new Error(error);
    }
  }

  async updatePosition(
    id: string,
    positionDTO: UpdatePositionDto,
    organization_id: string,
    user_id: string,
  ) {
    // Throws without an organization or user (fail closed).
    const scope = memberDeviceWhere(organization_id, user_id);
    try {
      // One query: a device outside the user's homes is "not found" (P2025).
      const updated = await this.dbService.device.update({
        data: {
          x: positionDTO.x,
          y: positionDTO.y,
          show_on_map: positionDTO.show_on_map,
        },
        select: {
          id: true,
          unique_id: true,
          name: true,
          description: true,
          category: true,
          attributes: true,
          disabled: true,
          created_at: true,
          updated_at: true,
          home_id: true,
          icon: true,
          model: true,
          show_on_map: true,
          x: true,
          y: true,
        },
        where: { ...scope, id },
      });
      return { ok: true, data: updated };
    } catch (error: any) {
      if (error.code === 'P2025') throw new Error('device not found');
      throw new Error(error);
    }
  }

  async delete(id: string, organization_id: string) {
    try {
      const verifyPermissions = await this.verifyOrganizationDevicesAccess(
        [id],
        organization_id,
      );
      if (!verifyPermissions.ok) {
        throw new Error('Access denied to delete request devices list');
      }
      const deleted = await this.dbService.device.delete({
        where: { id, organization_id },
        select: { home_id: true },
      });
      await this.republishEdge([deleted.home_id]);
      // ? Update uniqueId - device cache
      // if (!deleted.disabled) {
      //   await this.cacheService.del('h-device-uniqueid:' + deleted.unique_id);
      // }
      // if (deleted.home_id) {
      //   const redisKeyHomeIds = `h-home-id:${deleted.home_id}:devices-id`;
      //   await this.cacheService.sRem(redisKeyHomeIds, deleted.id);
      //   const redisKeyHomeUniqueIds = `h-home-uniqueid:${deleted.home?.unique_id}:devices-uniqueid`;
      //   await this.cacheService.sRem(redisKeyHomeUniqueIds, deleted.unique_id);
      // }
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  async findAllByHomeId(home_id: string, organization_id: string) {
    return await this.dbService.device.findMany({
      where: { home_id, organization_id },
      select: {
        ...this.prismaDeviceSelect,
        home: { select: { unique_id: true } },
      },
    });
  }

  async findByUniqueId(unique_id: string, organization_id: string) {
    return await this.dbService.device.findUnique({
      where: {
        unique_id_organization_id: {
          unique_id,
          organization_id,
        },
      },
      select: {
        ...this.prismaDeviceSelect,
        home: { select: { unique_id: true } },
      },
    });
  }

  async findAll(optionsDto: DevicePageOptionsDto, organization_id: string) {
    const { search, take, page, orderBy, sortOrder, home_id, protocol } =
      optionsDto;
    const skip = (page - 1) * take;

    const where: Prisma.DeviceWhereInput = {};
    if (search) {
      where.OR = [
        { unique_id: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
      ];
    }
    where.organization_id = organization_id;
    if (home_id) where.home_id = home_id;
    if (protocol) where.protocol = protocol;

    const [itemCount, devices] = await this.dbService.$transaction([
      this.dbService.device.count({ where }),
      this.dbService.device.findMany({
        skip,
        take,
        select: {
          ...this.prismaDeviceSelect,
          home: {
            select: {
              unique_id: true,
              name: true,
            },
          },
        },
        where,
        orderBy:
          orderBy === 'home'
            ? { home: { name: <Prisma.SortOrder>sortOrder } }
            : orderBy
              ? { [orderBy]: sortOrder }
              : { home: { name: <Prisma.SortOrder>sortOrder } },
      }),
    ]);
    const userPaginatedMeta = new DevicePageMetaDto({
      itemCount,
      pageOptions: optionsDto,
    });
    return { data: devices, meta: userPaginatedMeta };
  }

  async findOne(id: string, organization_id: string) {
    return await this.dbService.device.findUnique({
      where: { id, organization_id },
      select: {
        id: true,
        unique_id: true,
        name: true,
        description: true,
        category: true,
        attributes: true,
        disabled: true,
        created_at: true,
        updated_at: true,
        home_id: true,
        icon: true,
        model: true,
        show_on_map: true,
        x: true,
        y: true,
        learned_commands: {
          select: {
            id: true,
            name: true,
            command: true,
            updated_at: true,
          },
        },
      },
    });
  }

  async disableMany(ids: string[], user: ManagingUser) {
    const organization_id = user.organization_id;
    try {
      await this.assertManageableDevices(ids, user);
      const toDeletedFromCache = await this.dbService.device.findMany({
        where: {
          id: {
            in: ids,
          },
          organization_id,
        },
        select: {
          unique_id: true,
          disabled: true,
          id: true,
          home_id: true,
          home: { select: { unique_id: true } },
        },
      });
      // ! Delete from cache
      // await Promise.all(
      //   toDeletedFromCache.map(async (device) => {
      //     if (!device.disabled) {
      //       await this.cacheService.del('h-device-uniqueid:' + device.unique_id);
      //     }
      //     if (device.home_id) {
      //       const redisKeyHomeIds = `h-home-id:${device.home_id}:devices-id`;
      //       await this.cacheService.sRem(redisKeyHomeIds, device.id);
      //       const redisKeyHomeUniqueIds = `h-home-uniqueid:${device.home?.unique_id}:devices-uniqueid`;
      //       await this.cacheService.sRem(redisKeyHomeUniqueIds, device.unique_id);
      //     }
      //   }),
      // );
      await this.dbService.device.updateMany({
        where: {
          id: {
            in: ids,
          },
          ...manageableDeviceWhere(user),
        },
        data: {
          disabled: true,
        },
      });
      await this.republishEdge(toDeletedFromCache.map((d) => d.home_id));
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  async enableMany(ids: string[], user: ManagingUser) {
    const organization_id = user.organization_id;
    try {
      await this.assertManageableDevices(ids, user);
      const toAddToCache = await this.dbService.device.findMany({
        where: {
          id: {
            in: ids,
          },
          organization_id,
        },
        select: {
          unique_id: true,
          disabled: true,
          id: true,
          home_id: true,
          home: { select: { unique_id: true } },
        },
      });
      // ! Add to cache
      // await Promise.all(
      //   toAddToCache.map(async (device) => {
      //     if (device.disabled) {
      //       await this.cacheService.set(
      //         'h-device-uniqueid:' + device.unique_id,
      //         device.id,
      //       );
      //     }
      //     if (device.home_id) {
      //       const redisKeyHomeIds = `h-home-id:${device.home_id}:devices-id`;
      //       await this.cacheService.sAdd(redisKeyHomeIds, device.id);
      //       const redisKeyHomeUniqueIds = `h-home-uniqueid:${device.home?.unique_id}:devices-uniqueid`;
      //       await this.cacheService.sAdd(redisKeyHomeUniqueIds, device.unique_id);
      //     }
      //   }),
      // );

      await this.dbService.device.updateMany({
        where: {
          id: {
            in: ids,
          },
          ...manageableDeviceWhere(user),
        },
        data: {
          disabled: false,
        },
      });
      await this.republishEdge(toAddToCache.map((d) => d.home_id));
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  async sendCommand({
    commandDTO,
    organization_id,
    user_id,
    role,
  }: {
    commandDTO: CommandDeviceDto;
    organization_id: string;
    user_id: string;
    role: string;
  }) {
    // Same rules as the AI channels (executeOneCommand): USER and above
    // switch devices, GUEST only views, locks and sirens need MANAGER/ADMIN.
    if (!mayControlDevices(role)) {
      return {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        error: 'Your role can view devices but not control them',
      };
    }
    // Only devices in a home the user belongs to, whatever their role;
    // throws without an organization or user (fail closed).
    const device = await this.dbService.device.findFirst({
      where: {
        id: commandDTO.device_id,
        disabled: false,
        ...memberDeviceWhere(organization_id, user_id),
      },
      select: {
        unique_id: true,
        name: true,
        protocol: true,
        attributes: true,
        home: { select: { unique_id: true } },
      },
    });
    if (!device || !device.home) {
      return {
        ok: false,
        code: 'DEVICE_NOT_FOUND',
        error: 'Device not found, disabled or not in your homes',
      };
    }
    const command = commandDTO.command as Record<string, unknown>;
    // Nothing says what a command to it does (an alarm panel or siren from
    // HA Discovery, a zigbee device without exposes), or it is a lock or
    // siren: only a MANAGER or ADMIN (fails closed, as the AI channels do
    // for everyone).
    const refusal = commandRefusal({
      mayControl: true,
      mayCritical: mayRunCriticalActions(role),
      actions: () =>
        getAdapter(device.protocol).getAvailableActions(device.attributes),
      command,
    });
    if (refusal?.reason === 'UNKNOWN_ACTIONS') {
      return {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        error: `Only a MANAGER or ADMIN can control ${device.name}: its actions are not known`,
      };
    }
    if (refusal?.reason === 'CRITICAL') {
      return {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        error: `Only a MANAGER or ADMIN can operate locks and sirens (${refusal.keys.join(', ')} of ${device.name})`,
      };
    }
    return await this.natsClient.sendMessage<
      {
        ok: boolean;
        code?: string;
        error?: string;
        validationErrors?: {
          property: string;
          code: string;
          message: string;
        }[];
        retryAfterMs?: number;
      },
      {
        homeUniqueId: string;
        deviceUniqueId: string;
        organizationId: string;
        command: Record<string, unknown>;
        source: 'api';
        userId?: string;
      }
    >('mqtt-core.publish-command', {
      homeUniqueId: device.home.unique_id,
      deviceUniqueId: device.unique_id,
      organizationId: organization_id,
      command,
      source: 'api',
      userId: user_id,
    });
  }

  async createCommand({
    commandDTO,
    user,
  }: {
    commandDTO: CreateCommandDeviceDto;
    user: ManagingUser;
  }) {
    const organization_id = user.organization_id;
    await this.assertManageableDevices([commandDTO.device_id], user);
    await this.dbService.deviceLearnedCommands.create({
      data: {
        name: commandDTO.name,
        command: commandDTO.command,
        device: {
          connect: {
            id: commandDTO.device_id,
          },
        },
      },
    });
    const device = await this.dbService.device.findUnique({
      where: {
        id: commandDTO.device_id,
        organization_id,
      },
      select: {
        ...this.prismaDeviceSelect,
        attributes: true,
        learned_commands: {
          select: {
            id: true,
            name: true,
            command: true,
          },
        },
      },
    });
    return { ok: true, device };
  }

  async updateCommandName({
    id,
    commandDTO,
    user,
  }: {
    id: string;
    commandDTO: UpdateCommandNameDto;
    user: ManagingUser;
  }) {
    const organization_id = user.organization_id;
    const upt = await this.dbService.deviceLearnedCommands.update({
      where: {
        id,
        device: manageableDeviceWhere(user),
      },
      data: {
        name: commandDTO.name,
      },
      select: {
        device_id: true,
      },
    });
    const device = await this.dbService.device.findUnique({
      where: {
        id: upt.device_id,
        organization_id,
      },
      select: {
        ...this.prismaDeviceSelect,
        attributes: true,
        learned_commands: {
          select: {
            id: true,
            name: true,
            command: true,
          },
        },
      },
    });
    return { ok: true, device };
  }

  async deleteCommand({ id, user }: { id: string; user: ManagingUser }) {
    const organization_id = user.organization_id;
    const upt = await this.dbService.deviceLearnedCommands.delete({
      where: {
        id,
        device: manageableDeviceWhere(user),
      },
    });
    const device = await this.dbService.device.findUnique({
      where: {
        id: upt.device_id,
        organization_id,
      },
      select: {
        ...this.prismaDeviceSelect,
        attributes: true,
        learned_commands: {
          select: {
            id: true,
            name: true,
            command: true,
          },
        },
      },
    });
    return { ok: true, device };
  }

  // ! Last Data
  async findLastDeviceDataCurrentUser(
    user_id: string,
    organization_id: string,
  ) {
    const homes = await this.dbService.home.findMany({
      where: {
        organization_id,
        users: {
          some: {
            user_id,
          },
        },
      },
      select: {
        id: true,
        devices: {
          select: {
            id: true,
          },
        },
      },
    });
    const devices = homes.map((home) => home.devices).flat();
    const lastData = await this.dbService.sensorDataLast.findMany({
      where: {
        device_id: {
          in: devices.map((device) => device.id),
        },
      },
      select: {
        device_id: true,
        timestamp: true,
        data: true,
      },
    });
    return { ok: true, lastData };
  }
}
