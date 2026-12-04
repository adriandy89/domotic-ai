import { CacheService } from '@app/cache';
import { DbService, ManagingUser, manageableHomeWhere } from '@app/db';
import {
  CreateHomeDto,
  getKeyHomeUniqueIdOrgId,
  HomePageMetaDto,
  HomePageOptionsDto,
  LinksUUIDsDto,
  UpdateHomeDto,
} from '@app/models';
import { NatsClientService } from '@app/nats-client';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from 'generated/prisma/client';
import { decrypt } from '../utils';
import { MqttConnectionService } from './mqtt-connection.service';
import { EdgeSyncNotifier } from '../edge/edge-sync.notifier';
import { deriveEdgeToken } from '@app/edge-bundle';
import { Role } from 'generated/prisma/enums';

/** Who is reading a home: decides whether its secrets are included. */
export interface HomeViewer {
  id: string;
  role: string;
  organization_id: string;
}

@Injectable()
export class HomeService {
  readonly prismaHomesSelect: Prisma.HomeSelect = {
    id: true,
    unique_id: true,
    name: true,
    description: true,
    attributes: true,
    disabled: true,
    created_at: true,
    updated_at: true,
    last_update: true,
    icon: true,
    image: true,
    connected: true,
    edge_enabled: true,
    // Energy / pricing config consumed by the Reports + Dashboard pricing UI.
    tariff_type: true,
    tariff_config: true,
    kwh_price: true,
    currency: true,
    address: true,
    timezone: true,
    latitude: true,
    longitude: true,
  };

  constructor(
    private dbService: DbService,
    private readonly configService: ConfigService,
    private mqttCredentialsService: MqttConnectionService,
    private readonly cacheService: CacheService,
    private readonly natsClient: NatsClientService,
    private readonly edgeSync: EdgeSyncNotifier,
  ) {}

  async statisticsOrgHomes(organizationId: string) {
    const [countEnabledHomes, countDisabledHomes, organization] =
      await Promise.all([
        this.dbService.home.count({
          where: { organization_id: organizationId, disabled: false },
        }),
        this.dbService.home.count({
          where: { organization_id: organizationId, disabled: true },
        }),
        this.dbService.organization.findUnique({
          where: { id: organizationId },
          select: { max_homes: true },
        }),
      ]);
    const totalHomes = (countEnabledHomes ?? 0) + (countDisabledHomes ?? 0);
    return {
      totalHomes,
      enabledHomes: countEnabledHomes ?? 0,
      disabledHomes: countDisabledHomes ?? 0,
      maxHomes: organization?.max_homes ?? null,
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

  async verifyOrganizationHomesAccess(
    homesIds: string[],
    organization_id: string,
  ) {
    const totalHomes = await this.dbService.home.count({
      where: {
        id: {
          in: homesIds,
        },
        organization_id,
      },
    });
    if (totalHomes !== homesIds.length) {
      throw new Error('Home not found');
    }
    return { ok: true };
  }

  async verifyOrganizationUsersAccess(
    userHomeIds: string[],
    organization_id: string,
  ) {
    const totalUsers = await this.dbService.user.count({
      where: {
        id: {
          in: userHomeIds,
        },
        organization_id,
      },
    });
    if (totalUsers !== userHomeIds.length) {
      throw new Error('User not found');
    }
    return { ok: true };
  }

  async verifyLimitsOrganizationHomes(organization_id: string) {
    const organization = await this.dbService.organization.findUnique({
      where: {
        id: organization_id,
      },
      select: {
        max_homes: true,
      },
    });
    if (!organization) {
      throw new Error('Organization not found');
    }
    const totalHomes = await this.dbService.home.count({
      where: { organization_id },
    });
    if (totalHomes >= organization.max_homes)
      return { ok: false, message: 'Max homes limit reached' };
    return { ok: true };
  }

  async create(
    homeDTO: CreateHomeDto,
    organization_id: string,
    user_id: string,
  ) {
    const verifyLimits =
      await this.verifyLimitsOrganizationHomes(organization_id);
    if (!verifyLimits.ok) {
      throw new BadRequestException(verifyLimits.message);
    }
    const created = await this.dbService.home.create({
      data: {
        ...homeDTO,
        connected: false,
        organization_id,
      },
      select: this.prismaHomesSelect,
    });
    await this.dbService.userHome.create({
      data: {
        user_id,
        home_id: created.id,
      },
    });
    await this.cacheService.set(
      getKeyHomeUniqueIdOrgId(created.unique_id),
      organization_id,
    );
    try {
      // ? Create mqtt credentials (house owner: pub + sub) and MCP credentials (read-only) in parallel
      const [houseCreds, mcpCreds] = await Promise.all([
        this.mqttCredentialsService.createCredentials(created.unique_id),
        this.mqttCredentialsService.createMcpCredentials(created.unique_id),
      ]);
      // ? Update home mqtt credentials
      if (houseCreds.ok) {
        const updateData: Prisma.HomeUpdateInput = {
          mqtt_password: houseCreds.encryptedPassword,
          mqtt_username: created.unique_id,
          mqtt_id: houseCreds.mqttId,
        };
        if (mcpCreds.ok) {
          updateData.mcp_password = mcpCreds.encryptedPassword;
          updateData.mcp_username = `mcp-${created.unique_id}`;
          updateData.mcp_id = mcpCreds.mqttId;
        }
        const updated = await this.dbService.home.update({
          data: updateData,
          where: { id: created.id },
        });
        const decryptedPassword = houseCreds.encryptedPassword
          ? decrypt(houseCreds.encryptedPassword)
          : '';
        const decryptedMcpPassword =
          mcpCreds.ok && mcpCreds.encryptedPassword
            ? decrypt(mcpCreds.encryptedPassword)
            : '';
        return {
          ok: true,
          data: {
            ...updated,
            mqtt_password: decryptedPassword,
            mcp_password: decryptedMcpPassword,
          },
        };
      }
    } catch (error: any) {
      console.log('Error: ', error);
      throw new Error(error);
    }
    return { ok: true, data: created };
  }

  async update(
    id: string,
    homeDTO: UpdateHomeDto | any,
    organization_id: string,
  ) {
    try {
      const verifyPermissions = await this.verifyOrganizationHomesAccess(
        [id],
        organization_id,
      );
      if (!verifyPermissions.ok) {
        throw new Error('Access denied to delete request homes list');
      }
      const { organizationId, ...data } = homeDTO;

      const previous = await this.dbService.home.findUnique({
        where: { id, organization_id },
        select: {
          unique_id: true,
          disabled: true,
          id: true,
          devices: { select: { id: true, unique_id: true } },
          users: { select: { user_id: true } },
        },
      });

      if (!previous) {
        throw new Error('Home not found');
      }

      const updated = await this.dbService.home.update({
        data,
        select: this.prismaHomesSelect,
        where: { id },
      });
      // ? Update home caches devices
      // const redisKeyHomeIds = `h-home-id:${previous.id}:devices-id`;
      // const redisKeyHomeUniqueIdsPrev = `h-home-uniqueid:${previous.unique_id}:devices-uniqueid`;
      // const redisKeyHomeUniqueIdsUpd = `h-home-uniqueid:${updated.unique_id}:devices-uniqueid`;
      // if (previous.unique_id !== updated.unique_id) {
      //   if (!previous.disabled) {
      //     await this.cacheService.del(redisKeyHomeUniqueIdsPrev);
      //   }
      //   if (!updated.disabled) {
      //     previous.devices.map(async (d) => {
      //       if (d?.id) {
      //         await this.cacheService.sAdd(redisKeyHomeIds, d.id.toString());
      //         await this.cacheService.sAdd(redisKeyHomeUniqueIdsUpd, d.unique_id);
      //       }
      //     });
      //   }
      // } else {
      //   if (!previous.disabled && updated.disabled) {
      //     await this.cacheService.del(redisKeyHomeIds);
      //     await this.cacheService.del(redisKeyHomeUniqueIdsPrev);
      //   }
      //   if (previous.disabled && !updated.disabled) {
      //     previous.devices.map(async (d) => {
      //       if (d?.id) {
      //         await this.cacheService.sAdd(redisKeyHomeIds, d.id.toString());
      //         await this.cacheService.sAdd(redisKeyHomeUniqueIdsUpd, d.unique_id);
      //       }
      //     });
      //   }
      // }
      // // ? Update home caches users
      // if (!previous.disabled && updated.disabled) {
      //   previous.users.map(async (u) => {
      //     if (u?.user_id) {
      //       const redisKey = `h-user-id:${u.user_id}:homes-id`;
      //       await this.cacheService.sRem(redisKey, updated.id.toString());
      //     }
      //   });
      // }
      // if (previous.disabled && !updated.disabled) {
      //   previous.users.map(async (u) => {
      //     if (u?.user_id) {
      //       const redisKey = `h-user-id:${u.user_id}:homes-id`;
      //       await this.cacheService.sAdd(redisKey, updated.id.toString());
      //     }
      //   });
      // }
      // ? Change mqtt + mcp passwords to decrypted
      if (updated.mqtt_password) {
        updated.mqtt_password = decrypt(updated.mqtt_password);
      }
      if (updated.mcp_password) {
        updated.mcp_password = decrypt(updated.mcp_password);
      }
      // Republish the offline bundle when an edge-enabled home changes (e.g. it
      // was just enabled). No-op for non-edge homes.
      await this.edgeSync.notifyByHomeId(id);
      return { ok: true, data: updated };
    } catch (error: any) {
      if (error.code === 'P2025') throw new Error('role not found');
      throw new Error(error);
    }
  }

  /** Every id is a home the user may manage (see manageableHomeWhere). */
  private async assertManageableHomes(ids: string[], user: ManagingUser) {
    const unique = [...new Set(ids)];
    const found = await this.dbService.home.count({
      where: { id: { in: unique }, ...manageableHomeWhere(user) },
    });
    if (found !== unique.length) throw new Error('Home not found');
  }

  async updateAttributes(
    id: string,
    attributesDto: { attributes: object },
    user: ManagingUser,
  ) {
    const organization_id = user.organization_id;
    try {
      await this.assertManageableHomes([id], user);

      const updated = await this.dbService.home.update({
        data: { attributes: attributesDto.attributes },
        select: this.prismaHomesSelect,
        where: { id, organization_id },
      });

      return { ok: true, data: updated };
    } catch (error: any) {
      if (error.code === 'P2025') throw new Error('Home not found');
      throw new Error(error);
    }
  }

  async delete(id: string, organization_id: string) {
    try {
      const verifyPermissions = await this.verifyOrganizationHomesAccess(
        [id],
        organization_id,
      );
      if (!verifyPermissions.ok) {
        throw new Error('Access denied to delete request homes list');
      }
      const deleted = await this.dbService.home.delete({
        where: { id, organization_id },
        select: {
          ...this.prismaHomesSelect,
          mqtt_id: true,
          mcp_id: true,
          users: { select: { user_id: true } },
        },
      });
      await this.cacheService.del(getKeyHomeUniqueIdOrgId(deleted.unique_id));
      // ? Update home caches
      // if (!deleted.disabled) {
      //   const redisKeyHomeIds = `h-home-id:${deleted.id}:devices-id`;
      //   const redisKeyHomeUniqueIds = `h-home-uniqueid:${deleted.unique_id}:devices-uniqueid`;
      //   await this.cacheService.del(redisKeyHomeIds);
      //   await this.cacheService.del(redisKeyHomeUniqueIds);
      //   deleted.users?.map(async (u) => {
      //     if (u?.user_id) {
      //       const redisKey = `h-user-id:${u.user_id}:homes-id`;
      //       await this.cacheService.sRem(redisKey, deleted.id.toString());
      //     }
      //   });
      // }
      // ! Delete mqtt + mcp credentials in parallel
      await Promise.all([
        deleted.mqtt_id
          ? this.mqttCredentialsService.deleteCredentials(deleted.mqtt_id)
          : Promise.resolve(),
        deleted.mcp_id
          ? this.mqttCredentialsService.deleteCredentials(deleted.mcp_id)
          : Promise.resolve(),
      ]);
      return { ok: true };
    } catch (error: any) {
      console.log(error);
      throw new InternalServerErrorException(error);
    }
  }

  getMqttConfig() {
    return {
      mqttHost: this.configService.get('MQTT_SERVER_BASE'),
      mqttPort: this.configService.get('MQTT_PORT'),
    };
  }

  /**
   * Per-home edge auth token for the dashboard "Edge" integration snippet. Derived
   * from EDGE_SIGNING_SECRET + the home unique_id; the user copies it into that
   * home's edge `.env` as EDGE_AUTH_TOKEN. Scoped to the caller's organization.
   */
  async getEdgeToken(
    uniqueId: string,
    viewer: HomeViewer,
  ): Promise<{ edgeToken: string; configured: boolean }> {
    // The token signs the home's offline bundle: ADMIN or a member only.
    const home = await this.dbService.home.findUnique({
      where: {
        unique_id: uniqueId,
        organization_id: viewer.organization_id,
        ...(viewer.role === Role.ADMIN
          ? {}
          : { users: { some: { user_id: viewer.id } } }),
      },
      select: { id: true },
    });
    if (!home) throw new NotFoundException('Home not found');
    const master = this.configService.get<string>('EDGE_SIGNING_SECRET', '');
    return {
      configured: !!master,
      edgeToken: master ? deriveEdgeToken(master, uniqueId) : '',
    };
  }

  async findByUniqueId(unique_id: string, organization_id: string) {
    return await this.dbService.home.findUnique({
      where: { unique_id, organization_id },
      select: this.prismaHomesSelect,
    });
  }

  async findAllByUserId(user_id: string) {
    // const redisKeyHomesIds = `h-user-id:${userId}:homes-id`;
    // const homesIds = await this.cacheService.sMembers(redisKeyHomesIds);
    return await this.dbService.home.findMany({
      where: { users: { some: { user_id } } },
      select: {
        ...this.prismaHomesSelect,
        devices: {
          select: {
            id: true,
            unique_id: true,
            name: true,
            description: true,
            category: true,
            protocol: true,
            online: true,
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
        },
      },
    });
  }

  /**
   * A home's MQTT/MCP passwords and edge token give direct broker access to
   * its devices (bypassing roles and membership): only an ADMIN — who can add
   * themselves to any home anyway — or a member of the home gets them.
   */
  private revealSecrets<
    T extends {
      mqtt_password?: string | null;
      mcp_password?: string | null;
      users?: { user_id: string }[];
    },
  >(home: T, viewer: HomeViewer) {
    const { users, ...rest } = home;
    const allowed = viewer.role === Role.ADMIN || (users ?? []).length > 0;
    return {
      ...rest,
      mqtt_password:
        allowed && rest.mqtt_password ? decrypt(rest.mqtt_password) : null,
      mcp_password:
        allowed && rest.mcp_password ? decrypt(rest.mcp_password) : null,
    };
  }

  async findAll(optionsDto: HomePageOptionsDto, viewer: HomeViewer) {
    const organization_id = viewer.organization_id;
    const { search, take, page, orderBy, sortOrder } = optionsDto;
    const skip = (page - 1) * take;

    const where: Prisma.HomeWhereInput = search
      ? {
          OR: [
            { unique_id: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    where.organization_id = organization_id;

    const [itemCount, homes] = await this.dbService.$transaction([
      this.dbService.home.count({ where }),
      this.dbService.home.findMany({
        skip,
        take,
        select: {
          ...this.prismaHomesSelect,
          mqtt_password: true,
          mqtt_username: true,
          mcp_password: true,
          mcp_username: true,
          users: {
            where: { user_id: viewer.id },
            select: { user_id: true },
          },
        },
        where,
        orderBy: orderBy ? { [orderBy]: sortOrder } : undefined,
      }),
    ]);
    const userPaginatedMeta = new HomePageMetaDto({
      itemCount,
      pageOptions: optionsDto,
    });
    return {
      data: homes.map((home) => this.revealSecrets(home, viewer)),
      meta: userPaginatedMeta,
    };
  }

  async findOne(id: string, viewer: HomeViewer) {
    const found = await this.dbService.home.findUnique({
      where: { id, organization_id: viewer.organization_id },
      select: {
        ...this.prismaHomesSelect,
        mqtt_password: true,
        mqtt_username: true,
        mcp_password: true,
        mcp_username: true,
        users: {
          where: { user_id: viewer.id },
          select: { user_id: true },
        },
      },
    });
    if (!found) {
      throw new BadRequestException('Home not found');
    }
    return this.revealSecrets(found, viewer);
  }

  async disableMany(ids: string[], user: ManagingUser) {
    const organization_id = user.organization_id;
    try {
      await this.assertManageableHomes(ids, user);
      const toDeletedFromCache = await this.dbService.home.findMany({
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
          users: { select: { user_id: true } },
        },
      });
      // ! Delete from cache
      // await Promise.all(
      //   toDeletedFromCache.map(async (home) => {
      //     if (!home.disabled) {
      //       const redisKeyHomeIds = `h-home-id:${home.id}:devices-id`;
      //       const redisKeyHomeUniqueIds = `h-home-uniqueid:${home.unique_id}:devices-uniqueid`;
      //       await this.cacheService.del(redisKeyHomeIds);
      //       await this.cacheService.del(redisKeyHomeUniqueIds);
      //       home.users?.map(async (u) => {
      //         if (u?.user_id) {
      //           const redisKey = `h-user-id:${u.user_id}:homes-id`;
      //           await this.cacheService.sRem(redisKey, home.id.toString());
      //         }
      //       });
      //     }
      //   }),
      // );
      await this.dbService.home.updateMany({
        where: {
          id: {
            in: ids,
          },
          ...manageableHomeWhere(user),
        },
        data: {
          disabled: true,
        },
      });
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  async enableMany(ids: string[], user: ManagingUser) {
    const organization_id = user.organization_id;
    try {
      await this.assertManageableHomes(ids, user);
      const toAddToCache = await this.dbService.home.findMany({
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
          users: { select: { user_id: true } },
          devices: { select: { id: true, unique_id: true } },
        },
      });
      // ! Add to cache
      // await Promise.all(
      //   toAddToCache.map(async (home) => {
      //     if (home.disabled) {
      //       home.users?.map(async (u) => {
      //         if (u?.user_id) {
      //           const redisKey = `h-user-id:${u.user_id}:homes-id`;
      //           await this.cacheService.sAdd(redisKey, home.id.toString());
      //         }
      //       });
      //       home.devices.map(async (d) => {
      //         if (d?.id) {
      //           const redisKey = `h-home-id:${home.id}:devices-id`;
      //           const redisKeyUnique = `h-home-uniqueid:${home.unique_id}:devices-uniqueid`;
      //           await this.cacheService.sAdd(redisKey, d.id.toString());
      //           await this.cacheService.sAdd(redisKeyUnique, d.unique_id);
      //         }
      //       });
      //     }
      //   }),
      // );
      await this.dbService.home.updateMany({
        where: {
          id: {
            in: ids,
          },
          ...manageableHomeWhere(user),
        },
        data: {
          disabled: false,
        },
      });
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  // ! Home - User

  async findUsersAllLinks(home_id: string, organization_id: string) {
    const users = await this.dbService.user.findMany({
      where: { organization_id },
      select: {
        id: true,
        name: true,
        email: true,
        is_active: true,
      },
    });
    const userHomes = await this.dbService.userHome.findMany({
      where: { home_id },
      select: { user_id: true },
    });
    const linkedUserIds = new Set(userHomes.map((ud) => ud.user_id));
    const usersWithLinks = users.map((user) => ({
      ...user,
      linked: linkedUserIds.has(user.id),
    }));
    return { users: usersWithLinks ?? [] };
  }

  async linksUsersHomes(data: LinksUUIDsDto, organization_id: string) {
    try {
      const verifyUsersPermissions = await this.verifyOrganizationUsersAccess(
        [...data.toDelete, ...data.toUpdate],
        organization_id,
      );
      const verifyHomesPermissions = await this.verifyOrganizationHomesAccess(
        data.uuids,
        organization_id,
      );
      if (!verifyUsersPermissions.ok || !verifyHomesPermissions.ok) {
        throw new Error('Access denied to all request homes or users');
      }
      await Promise.all(
        data.uuids.map((home_id) => {
          return this.dbService.userHome.createMany({
            data: data.toUpdate.map((user_id) => ({
              home_id,
              user_id,
            })),
            skipDuplicates: true,
          });
        }),
      );
      await Promise.all(
        data.uuids.map((home_id) => {
          return this.dbService.userHome.deleteMany({
            where: {
              user_id: {
                in: data.toDelete,
              },
              home_id,
            },
          });
        }),
      );
      // Members changed: the offline bundle only runs automations of members.
      await Promise.all(
        data.uuids.map((home_id) => this.edgeSync.notifyByHomeId(home_id)),
      );
      return { ok: true };
    } catch (error: any) {
      throw new Error(error);
    }
  }

  // async refreshUserRulesSchedules(ids: string[]) {
  //   await this.natsClient.emit('rules.refresh_users_rules', { ids });
  //   await this.natsClient.emit('schedules.refresh_users_schedules', { ids });
  // }
}
