import type { SessionUser } from '@app/models';
import { ChatMessageDto } from '@app/models';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetUserInfo } from '../auth/decorators';
import { AuthenticatedGuard } from '../auth/guards';
import { RateLimit } from '../security/rate-limit';
import { AIChatRequest, AiDailyLimitError, AiService } from './ai.service';

@ApiTags('AI')
@Controller('ai')
@UseGuards(AuthenticatedGuard)
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(private readonly aiService: AiService) {}

  // Each message is an LLM call: 20 a minute here, and a daily count
  // shared with Telegram (AiService).
  @Post('chat')
  @RateLimit(20)
  @ApiOperation({
    summary: 'Send a message to the AI assistant',
    description:
      'Chat with the AI assistant. Supports conversation continuity through conversationId.',
  })
  async chat(
    @Body() body: ChatMessageDto,
    @GetUserInfo() user: SessionUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userId = user.id;

    // Generar nuevo conversationId si no se proporciona
    const conversationId = body.conversationId || user.id;

    const request: AIChatRequest = {
      userId,
      message: body.message,
      conversationId,
      timeZone: body.timeZone,
    };

    this.logger.log(
      `User ${userId} sent message: "${body.message.substring(0, 50)}..."`,
    );

    let response: Awaited<ReturnType<AiService['chat']>>;
    try {
      response = await this.aiService.chat(request);
    } catch (error) {
      if (!(error instanceof AiDailyLimitError)) throw error;
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'AI_DAILY_LIMIT',
          message: error.message,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return {
      message: response.response,
      conversationId: response.conversationId,
    };
  }
}
