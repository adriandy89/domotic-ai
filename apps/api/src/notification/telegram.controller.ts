import type { SessionUser } from '@app/models';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiParam } from '@nestjs/swagger';
import { Role } from 'generated/prisma/enums';
import { AuthenticatedGuard } from '../auth';
import { GetUserInfo, Permissions } from '../auth/decorators';
import { PermissionsGuard } from '../auth/guards';
import { MINUTE, NoRateLimit, RateLimit } from '../security/rate-limit';
import { TelegramService } from './telegram.service';

@Controller('telegram')
export class TelegramController {
  private readonly logger = new Logger(TelegramController.name);

  constructor(private readonly telegramService: TelegramService) {}

  // Telegram's servers: not rate limited; a call without the secret is
  // refused before any work is queued.
  @Post('webhook')
  @NoRateLimit()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Body() update: any,
    @Headers('x-telegram-bot-api-secret-token') secretToken: string,
  ) {
    if (!this.telegramService.isWebhookAuthentic(secretToken)) {
      this.logger.warn('Refused a Telegram webhook call without its secret');
      throw new UnauthorizedException();
    }
    this.logger.log('Received Telegram webhook update');
    try {
      setImmediate(async () => {
        try {
          await this.telegramService.processWebhookUpdate(update, secretToken);
        } catch (error: any) {
          this.logger.error(
            `Error processing webhook: ${error.message}`,
            error.stack,
          );
        }
      });

      return { success: true };
    } catch (error: any) {
      this.logger.error(
        `Error handling webhook: ${error.message}`,
        error.stack,
      );
      return { success: false, error: error.message };
    }
  }

  @Post('user/:id/generate-code')
  @RateLimit(5, 10 * MINUTE)
  @ApiParam({ name: 'id', type: String, required: true })
  @UseGuards(AuthenticatedGuard)
  @Permissions([Role.USER, Role.MANAGER])
  @UseGuards(PermissionsGuard)
  async generateTelegramVerificationCode(
    @Param('id', ParseUUIDPipe) id: string,
    @GetUserInfo() user: SessionUser,
  ) {
    // Whoever sends the code to the bot receives this user's alerts and talks
    // to the AI as them: only the user, or an ADMIN of their organization.
    if (!(await this.telegramService.canGenerateCodeFor(user, id))) {
      return {
        success: false,
        error: 'You do not have permission to perform this action',
      };
    }
    try {
      const code = await this.telegramService.generateVerificationCode(id);
      return {
        success: true,
        code,
        botLink: this.telegramService.getBotLink(),
        instructions:
          'Start a conversation with our Telegram bot and send the command /verify followed by this code.',
      };
    } catch (error: any) {
      this.logger.error(
        `Error generating Telegram code: ${error.message}`,
        error.stack,
      );
      return {
        success: false,
        error: 'Could not generate verification code',
      };
    }
  }
}
