/**
 * DisplayModule wiring: every provider and controller resolves (a missing
 * provider would only show when the API boots in production).
 */
import { CacheService } from '@app/cache';
import { DbService } from '@app/db';
import { NatsClientService } from '@app/nats-client';
import { ConfigModule } from '@nestjs/config';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LiveEventsService } from '../sse/live-events.service';
import { DisplayAdminController } from './display-admin.controller';
import { DisplayModule } from './display.module';
import { DisplayController } from './display.controller';

@Global()
@Module({
  providers: [LiveEventsService, { provide: CacheService, useValue: {} }],
  exports: [LiveEventsService, CacheService],
})
class FakeGlobals {}

describe('DisplayModule', () => {
  it('resolves its controllers and services', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        FakeGlobals,
        DisplayModule,
      ],
    })
      .overrideProvider(DbService)
      .useValue({})
      .overrideProvider(NatsClientService)
      .useValue({})
      .compile();
    expect(moduleRef.get(DisplayController)).toBeDefined();
    expect(moduleRef.get(DisplayAdminController)).toBeDefined();
    await moduleRef.close();
  });
});
