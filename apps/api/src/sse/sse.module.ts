import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LiveEventsService } from './live-events.service';
import { SSEController } from './sse.controller';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [SSEController],
  providers: [LiveEventsService],
  exports: [LiveEventsService],
})
export class SSEModule {}
