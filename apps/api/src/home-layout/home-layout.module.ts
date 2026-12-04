import { Module } from '@nestjs/common';
import { HomeLayoutController } from './home-layout.controller';
import { HomeLayoutService } from './home-layout.service';
import { HomeLayoutAssistantService } from './layout-assistant.service';
import { HomeLayoutReplayService } from './layout-replay.service';

@Module({
  controllers: [HomeLayoutController],
  providers: [
    HomeLayoutService,
    HomeLayoutAssistantService,
    HomeLayoutReplayService,
  ],
})
export class HomeLayoutModule {}
