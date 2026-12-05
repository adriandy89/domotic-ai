import { Controller, Logger } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload } from '@nestjs/microservices';
import { CommandSource, EDGE_PATTERNS } from '@app/models';
import { MqttCoreService, PublishCommandResult } from './mqtt-core.service';
import { EdgeBundlePublisherService } from './services/edge-bundle-publisher.service';

interface PublishCommandPayload {
  homeUniqueId: string;
  deviceUniqueId: string;
  organizationId: string;
  command: Record<string, unknown>;
  /** Origin of the command — used for audit. Defaults to 'api'. */
  source?: CommandSource;
  /** User id originating the command (for audit). */
  userId?: string;
  /** The display that sent it (source `display`), for audit. */
  displayTokenId?: string;
}

@Controller()
export class MqttCoreController {
  private readonly logger = new Logger(MqttCoreController.name);

  constructor(
    private readonly mqttCoreService: MqttCoreService,
    private readonly edgeBundlePublisher: EdgeBundlePublisherService,
  ) {}

  @EventPattern(EDGE_PATTERNS.PUBLISH_BUNDLE)
  async publishEdgeBundle(
    @Payload() payload: { homeUniqueId: string },
  ): Promise<void> {
    try {
      await this.edgeBundlePublisher.publish(payload.homeUniqueId);
    } catch (error: any) {
      this.logger.error(
        `publishEdgeBundle failed for ${payload?.homeUniqueId}: ${error?.message}`,
      );
    }
  }

  @MessagePattern('mqtt-core.publish-command')
  async publishCommand(
    @Payload() payload: PublishCommandPayload,
  ): Promise<PublishCommandResult> {
    try {
      return await this.mqttCoreService.publishCommand(payload);
    } catch (error: any) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(
        `publishCommand failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      return { ok: false, code: 'PUBLISH_FAILED', error: message };
    }
  }
}
