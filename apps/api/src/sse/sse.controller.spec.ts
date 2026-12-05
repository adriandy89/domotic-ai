/**
 * SSEController — a user's stream only carries events addressed to them, and
 * never the list of recipients. Covers the home layout topic: a saved layout
 * reaches the members of that home only.
 */
import type { MessageEvent } from '@nestjs/common';
import type { SessionUser } from '@app/models';
import type { Request } from 'express';
import type { Subscription } from 'rxjs';
import type { AuthService } from '../auth';
import { LiveEventsService } from './live-events.service';
import { SSEController } from './sse.controller';

function setup() {
  const auth = { sessionAccess: jest.fn().mockResolvedValue({ ok: true }) };
  const live = new LiveEventsService();
  const controller = new SSEController(auth as unknown as AuthService, live);
  const received: { topic: string; payload: Record<string, unknown> }[] = [];
  const sub: Subscription = controller
    .stream(
      { id: 'u1' } as SessionUser,
      { sessionID: 's1' } as unknown as Request,
    )
    .subscribe((e: MessageEvent) => {
      const msg = JSON.parse(e.data as string) as {
        topic: string;
        payload: Record<string, unknown>;
      };
      if (msg.topic !== 'ping') received.push(msg);
    });
  return { controller, received, sub };
}

describe('SSEController — home.layout.updated', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  afterEach(() => {
    ctx.sub.unsubscribe();
    ctx.controller.onModuleDestroy();
  });

  it('delivers a layout update to a member, without the recipients', () => {
    ctx.controller.handleHomeLayoutUpdated({
      homeId: 'h1',
      version: 3,
      userIds: ['u1', 'u2'],
    });
    expect(ctx.received).toEqual([
      { topic: 'home.layout.updated', payload: { homeId: 'h1', version: 3 } },
    ]);
  });

  it('does not deliver it to anyone else', () => {
    ctx.controller.handleHomeLayoutUpdated({
      homeId: 'h2',
      version: 1,
      userIds: ['u2'],
    });
    expect(ctx.received).toEqual([]);
  });

  it('fails closed without recipients', () => {
    ctx.controller.handleHomeLayoutUpdated({
      homeId: 'h2',
      version: 1,
    } as never);
    expect(ctx.received).toEqual([]);
  });
});
