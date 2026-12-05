import { CacheModule } from '@app/cache';
import { DbModule } from '@app/db';
import { NatsClientModule } from '@app/nats-client';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AiModule } from './ai';
import { AlexaModule } from './alexa/alexa.module';
import { AuthModule } from './auth';
import { DeviceModule } from './device';
import { EdgeModule } from './edge/edge.module';
import { HomeModule } from './home';
import { HomeLayoutModule } from './home-layout/home-layout.module';
import { XiaozhiIntegrationModule } from './integrations/xiaozhi/xiaozhi.module';
import { McpModule } from './mcp/mcp.module';
import { DisplayModule } from './display/display.module';
import { NotificationModule } from './notification';
import { PricingModule } from './pricing';
import { ReportsModule } from './reports';
import { RuleModule } from './rule';
import { ScheduleModule } from './schedule';
import { ApplianceMonitorModule } from './appliance-monitor/appliance-monitor.module';
import { AppThrottlerGuard, THROTTLERS } from './security/rate-limit';
import { SSEModule } from './sse';
import { UserModule } from './user';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    CacheModule.forRootAsync(),
    NatsClientModule,
    DbModule,
    HttpModule.register({
      global: true,
      timeout: 15_000,
      maxRedirects: 5,
    }),
    // HTTP only, in memory (a single API replica): see security/rate-limit.
    ThrottlerModule.forRoot({ throttlers: THROTTLERS }),
    SSEModule,
    AuthModule,
    HomeModule,
    HomeLayoutModule,
    UserModule,
    DeviceModule,
    RuleModule,
    ScheduleModule,
    ApplianceMonitorModule,
    EdgeModule,
    ReportsModule,
    PricingModule,
    NotificationModule,
    AiModule,
    McpModule,
    DisplayModule,
    XiaozhiIntegrationModule,
    AlexaModule,
  ],
  controllers: [],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
