import type { SessionUser } from '@app/models';
import { PutHomeLayoutDto } from '@app/models';
import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Role } from 'generated/prisma/enums';
import { GetUserInfo, Permissions } from '../auth/decorators';
import { AuthenticatedGuard, PermissionsGuard } from '../auth/guards';
import { HomeLayoutService } from './home-layout.service';

/**
 * The 3D layout of a home. Reading: any member of the home. Writing: MANAGER
 * (ADMIN passes), member of the home. Bodies up to 512 KB on these routes
 * only (see security/body-limits.ts).
 */
@ApiTags('Home layout')
@Controller('homes')
@UseGuards(AuthenticatedGuard)
export class HomeLayoutController {
  constructor(private readonly layouts: HomeLayoutService) {}

  @Get(':id/layout')
  get(@Param('id') id: string, @GetUserInfo() user: SessionUser) {
    return this.layouts.get(id, user);
  }

  @Put(':id/layout')
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  put(
    @Param('id') id: string,
    @Body() body: PutHomeLayoutDto,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.put(id, user, body);
  }
}
