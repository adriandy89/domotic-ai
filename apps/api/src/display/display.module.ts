import { DbModule } from '@app/db';
import { NatsClientModule } from '@app/nats-client';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { EdgeModule } from '../edge/edge.module';
import { DisplayAdminController } from './display-admin.controller';
import { DisplayAuthMiddleware } from './display-auth.middleware';
import { DisplayCommandService } from './display-command.service';
import { DisplaySnapshotService } from './display-snapshot.service';
import { DisplayStreamService } from './display-stream.service';
import { DisplayTokenGuard } from './display-token.guard';
import { DisplayTokenService } from './display-token.service';
import { DisplayController } from './display.controller';

/**
 * Home displays (Orange Pi touchscreens): their tokens, managed from the
 * homes admin, and the display API they call with them
 * (spec docs/superpowers/specs/2026-12-05-home-display-design.md).
 */
@Module({
  imports: [DbModule, NatsClientModule, EdgeModule],
  controllers: [DisplayAdminController, DisplayController],
  providers: [
    DisplayTokenService,
    DisplaySnapshotService,
    DisplayStreamService,
    DisplayCommandService,
    DisplayTokenGuard,
  ],
  exports: [DisplayTokenService],
})
export class DisplayModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Only the display API: the admin routes use the session.
    consumer.apply(DisplayAuthMiddleware).forRoutes(DisplayController);
  }
}
