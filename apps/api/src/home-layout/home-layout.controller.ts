import type { SessionUser } from '@app/models';
import { PutHomeLayoutDto } from '@app/models';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Role } from 'generated/prisma/enums';
import { GetUserInfo, Permissions } from '../auth/decorators';
import { AuthenticatedGuard, PermissionsGuard } from '../auth/guards';
import { BurstLimit, RateLimit } from '../security/rate-limit';
import { HomeLayoutService } from './home-layout.service';

/**
 * The 3D layout of a home and its saved versions. Reading the layout: any
 * member of the home. Writing, deleting and the history: MANAGER (ADMIN
 * passes), member of the home. Bodies up to 512 KB on the PUT only (see
 * security/body-limits.ts); each save writes the layout and a revision, so
 * saves are limited well below the default rate (the editor saves by hand).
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
  @RateLimit(20)
  @BurstLimit(5)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  put(
    @Param('id') id: string,
    @Body() body: PutHomeLayoutDto,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.put(id, user, body);
  }

  @Delete(':id/layout')
  @RateLimit(10)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  remove(
    @Param('id') id: string,
    @Query('baseVersion', ParseIntPipe) baseVersion: number,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.remove(id, user, baseVersion);
  }

  @Get(':id/layout/revisions')
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  revisions(@Param('id') id: string, @GetUserInfo() user: SessionUser) {
    return this.layouts.revisions(id, user);
  }

  @Get(':id/layout/revisions/:version')
  @RateLimit(60)
  @Permissions([Role.MANAGER])
  @UseGuards(PermissionsGuard)
  revision(
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.layouts.revision(id, user, version);
  }
}
