import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SSEController } from './sse.controller';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [SSEController],
  providers: [],
})
export class SSEModule {}
