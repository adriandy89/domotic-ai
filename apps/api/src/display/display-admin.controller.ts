import type { SessionUser } from '@app/models';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Role } from 'generated/prisma/enums';
import { GetUserInfo, Permissions } from '../auth/decorators';
import { AuthenticatedGuard, PermissionsGuard } from '../auth/guards';
import { RateLimit } from '../security/rate-limit';
import { DisplayTokenService } from './display-token.service';
import { CreateDisplayDto } from './dto/create-display.dto';

/**
 * A home's displays (Orange Pi touchscreens): an ADMIN, or a MANAGER who is
 * a member of the home. The raw token is only ever in the create response.
 * `@Permissions` goes on every handler: PermissionsGuard reads the handler's
 * metadata only, so on the class it would be ignored.
 */
@ApiTags('Displays')
@Controller('homes/:homeId/displays')
@UseGuards(AuthenticatedGuard, PermissionsGuard)
export class DisplayAdminController {
  constructor(private readonly tokens: DisplayTokenService) {}

  @Get()
  @Permissions([Role.MANAGER])
  list(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @GetUserInfo() user: SessionUser,
  ) {
    return this.tokens.list(homeId, user);
  }

  @Post()
  @Permissions([Role.MANAGER])
  @RateLimit(10)
  create(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @GetUserInfo() user: SessionUser,
    @Body() dto: CreateDisplayDto,
  ) {
    return this.tokens.create(homeId, user, dto);
  }

  @Delete(':displayId')
  @Permissions([Role.MANAGER])
  async revoke(
    @Param('homeId', ParseUUIDPipe) homeId: string,
    @Param('displayId', ParseUUIDPipe) displayId: string,
    @GetUserInfo() user: SessionUser,
  ) {
    await this.tokens.revoke(homeId, displayId, user);
    return { ok: true };
  }
}
