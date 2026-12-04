import { CacheService } from '@app/cache';
import { NatsClientService } from '@app/nats-client';
import { Injectable, Logger } from '@nestjs/common';

export interface AIChatRequest {
  userId: string;
  message: string;
  conversationId: string;
  timeZone?: string;
}

export interface AIChatResponse {
  response: string;
  conversationId: string;
}

/** Messages a user may send to the AI agent per UTC day (LLM cost). */
export const AI_DAILY_MESSAGES = 300;

/** The user has spent today's AI messages. */
export class AiDailyLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('AI daily message limit reached');
  }
}

/** Seconds until 00:00 UTC, when the daily count starts again. */
export function secondsUntilUtcMidnight(now: Date): number {
  const midnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  return Math.max(1, Math.ceil((midnight - now.getTime()) / 1000));
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly natsClient: NatsClientService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Envía un mensaje al agente de IA y recibe una respuesta. Cada mensaje,
   * venga de la web o de Telegram, gasta uno de los del día del usuario:
   * lanza AiDailyLimitError cuando ya no quedan.
   */
  async chat(request: AIChatRequest) {
    const now = new Date();
    // Shared by every API process and kept across restarts (Redis).
    const used = await this.cache.incrWithExpire(
      `ai:daily:${request.userId}:${now.toISOString().slice(0, 10)}`,
      2 * 24 * 3600,
    );
    if (used < 0) {
      // Counter unavailable: no LLM call that cannot be counted.
      return {
        response: 'Error al procesar tu solicitud',
        error: 'AI usage counter unavailable',
        conversationId: request.conversationId,
      };
    }
    if (used > AI_DAILY_MESSAGES) {
      throw new AiDailyLimitError(secondsUntilUtcMidnight(now));
    }

    this.logger.log(
      `Sending message to AI service for user: ${request.userId}`,
    );

    try {
      const response = await this.natsClient.sendMessage('ai.generate', {
        userId: request.userId,
        message: request.message,
        conversationId: request.conversationId,
        timeZone: request.timeZone,
      });

      return {
        response,
        conversationId: request.conversationId,
      };
    } catch (error: any) {
      this.logger.error('Error calling AI service:', error);
      return {
        response: 'Error al procesar tu solicitud',
        error: error.message,
        conversationId: request.conversationId,
      };
    }
  }
}
