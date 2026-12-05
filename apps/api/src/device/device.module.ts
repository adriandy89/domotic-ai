import { Module } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceController } from './device.controller';
import { EdgeModule } from '../edge/edge.module';

@Module({
  // The edge bundle lists the devices a home's displays may command.
  imports: [EdgeModule],
  controllers: [DeviceController],
  providers: [DeviceService],
  exports: [DeviceService],
})
export class DeviceModule {}
