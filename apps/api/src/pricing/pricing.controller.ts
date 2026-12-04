import {
  AdminPricingRefreshDto,
  HomePriceCurveResponseDto,
  HomePricesQueryDto,
  HomeTariffResponseDto,
  PricingProviderAdminDto,
  PricingProviderDto,
  ProviderPricesQueryDto,
  ProviderPricesResponseDto,
  UpdateHomeTariffDto,
  UpdateProviderCredentialsDto,
} from '@app/models';
import type { SessionUser } from '@app/models';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from 'generated/prisma/enums';
import { GetUserInfo, Permissions } from '../auth/decorators';
import {
  AuthenticatedGuard,
  PermissionsGuard,
  PlatformAdminGuard,
} from '../auth/guards';
import { BurstLimit, RateLimit } from '../security/rate-limit';
import { refreshRangeError } from './refresh-range';
import { PriceFetchService } from './price-fetch.service';
import { PricingService } from './pricing.service';

@Controller('pricing')
@UseGuards(AuthenticatedGuard)
export class PricingController {
  constructor(
    private readonly pricingService: PricingService,
    private readonly priceFetchService: PriceFetchService,
  ) {}

  @Get('providers')
  @Permissions([Role.USER, Role.MANAGER])
  @UseGuards(PermissionsGuard)
  getProviders(): PricingProviderDto[] {
    return this.pricingService.listProviders();
  }

  @Get('homes/:homeId/tariff')
  @Permissions([Role.USER, Role.MANAGER])
  @UseGuards(PermissionsGuard)
  async getHomeTariff(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @GetUserInfo() user: SessionUser,
  ): Promise<HomeTariffResponseDto> {
    return this.pricingService.getHomeTariff(user.id, homeId);
  }

  @Put('homes/:homeId/tariff')
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  async updateHomeTariff(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @Body() dto: UpdateHomeTariffDto,
    @GetUserInfo() user: SessionUser,
  ): Promise<HomeTariffResponseDto> {
    return this.pricingService.updateHomeTariff(user.id, homeId, dto);
  }

  // The dashboard asks for every home's prices at once.
  @Get('homes/:homeId/prices')
  @RateLimit(1200)
  @BurstLimit(300)
  @Permissions([Role.USER, Role.MANAGER])
  @UseGuards(PermissionsGuard)
  async getHomePrices(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @Query() q: HomePricesQueryDto,
    @GetUserInfo() user: SessionUser,
  ): Promise<HomePriceCurveResponseDto> {
    return this.pricingService.getHomePriceCurve(user.id, homeId, {
      from: q.from,
      to: q.to,
    });
  }

  @Get('prices')
  @Permissions([Role.USER, Role.MANAGER])
  @UseGuards(PermissionsGuard)
  async getProviderPrices(
    @Query() q: ProviderPricesQueryDto,
  ): Promise<ProviderPricesResponseDto> {
    return this.pricingService.getProviderPrices(q.source, q.zone, q.from, q.to);
  }

  @Post('admin/refresh')
  @RateLimit(5)
  @Permissions([Role.ADMIN])
  // Provider tokens and prices are platform-wide, not per organization.
  @UseGuards(PermissionsGuard, PlatformAdminGuard)
  async refresh(
    @Body() dto: AdminPricingRefreshDto,
  ): Promise<{ upserted: number }> {
    const rangeError = refreshRangeError(dto.from, dto.to);
    if (rangeError) throw new BadRequestException(rangeError);
    return this.priceFetchService.refresh(dto);
  }

  @Get('admin/providers')
  @Permissions([Role.ADMIN])
  // Provider tokens and prices are platform-wide, not per organization.
  @UseGuards(PermissionsGuard, PlatformAdminGuard)
  getAdminProviders(): PricingProviderAdminDto[] {
    return this.pricingService.listProvidersAdmin();
  }

  @Put('admin/providers/:source/credentials')
  @Permissions([Role.ADMIN])
  // Provider tokens and prices are platform-wide, not per organization.
  @UseGuards(PermissionsGuard, PlatformAdminGuard)
  async updateProviderCredentials(
    @Param('source') source: string,
    @Body() dto: UpdateProviderCredentialsDto,
  ): Promise<PricingProviderAdminDto> {
    return this.pricingService.updateProviderCredentials(source, dto);
  }
}
