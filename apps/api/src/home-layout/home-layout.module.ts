import { Module } from '@nestjs/common';
import { HomeLayoutController } from './home-layout.controller';
import { HomeLayoutService } from './home-layout.service';
import { HomeLayoutAssistantService } from './layout-assistant.service';

@Module({
  controllers: [HomeLayoutController],
  providers: [HomeLayoutService, HomeLayoutAssistantService],
})
export class HomeLayoutModule {}
