/**
 * DisplayStreamService — a display's live stream carries only its home's
 * device and home events, never user events nor recipients, ends when its
 * token stops being valid, and a token holds at most two streams.
 */
import { HttpException } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';
import { LiveEventsService } from '../sse/live-events.service';
import { DisplayStreamService } from './display-stream.service';

const DISPLAY = {
  tokenId: 'd1',
  name: 'Cocina',
  homeId: 'h1',
  homeUniqueId: 'home-u1',
  organizationId: 'org1',
  allowControl: true,
  allowCritical: true,
  language: 'es',
};

function setup(valid: () => Promise<boolean> = async () => true) {
  const live = new LiveEventsService();
  const tokens = { stillValid: jest.fn(valid) };
  const service = new DisplayStreamService(live, tokens as any);
  const received: { topic: string; payload: Record<string, unknown> }[] = [];
  let completed = false;
  const open = () =>
    service.stream(DISPLAY).subscribe({
      next: (e: MessageEvent) => {
        const msg = JSON.parse(e.data as string);
        if (msg.topic !== 'ping') received.push(msg);
      },
      complete: () => {
        completed = true;
      },
    });
  return { live, tokens, service, received, open, done: () => completed };
}

describe('DisplayStreamService', () => {
  afterEach(() => jest.useRealTimers());

  it('sends the home device events, without the recipients', () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish({
      topic: 'sensor.data',
      payload: {
        homeId: 'h1',
        userIds: ['u1'],
        deviceId: 'dev1',
        timestamp: '2026-12-05T10:00:00.000Z',
        data: { state: 'ON' },
      },
    });
    live.publish({
      topic: 'device.availability',
      payload: {
        homeId: 'h1',
        userIds: ['u1'],
        deviceId: 'dev1',
        online: false,
      },
    });
    live.publish({
      topic: 'home.status',
      payload: { homeId: 'h1', userIds: ['u1'], connected: true },
    });
    expect(received).toEqual([
      {
        topic: 'sensor.data',
        payload: {
          deviceId: 'dev1',
          timestamp: '2026-12-05T10:00:00.000Z',
          data: { state: 'ON' },
        },
      },
      {
        topic: 'device.availability',
        payload: { deviceId: 'dev1', online: false },
      },
      { topic: 'home.status', payload: { connected: true } },
    ]);
    sub.unsubscribe();
  });

  it('turns a saved layout into a model change', () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish({
      topic: 'home.layout.updated',
      payload: { homeId: 'h1', version: 4, userIds: ['u1'] },
    });
    expect(received).toEqual([{ topic: 'display.model.changed', payload: {} }]);
    sub.unsubscribe();
  });

  it('sends nothing of another home', () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish({
      topic: 'sensor.data',
      payload: {
        homeId: 'h2',
        userIds: [],
        deviceId: 'x',
        timestamp: 1,
        data: {},
      },
    });
    live.publish({
      topic: 'home.layout.updated',
      payload: { homeId: 'h2', version: 1, userIds: [] },
    });
    live.publish({
      topic: 'sensor.data',
      payload: { deviceId: 'x', data: {} },
    });
    expect(received).toEqual([]);
    sub.unsubscribe();
  });

  it('never sends user events, even with the home id', () => {
    const { live, received, open } = setup();
    const sub = open();
    for (const topic of [
      'user.sensor-notification',
      'user.attributes.updated',
      'user.session.revoked',
      'something.new',
    ])
      live.publish({ topic, payload: { homeId: 'h1', userId: 'u1' } });
    expect(received).toEqual([]);
    sub.unsubscribe();
  });

  it('ends when the token is no longer valid', async () => {
    jest.useFakeTimers();
    let valid = true;
    const { open, done, tokens } = setup(async () => valid);
    const sub = open();
    await jest.advanceTimersByTimeAsync(15_000);
    expect(done()).toBe(false);
    valid = false;
    await jest.advanceTimersByTimeAsync(15_000);
    expect(tokens.stillValid).toHaveBeenCalledWith('d1');
    expect(done()).toBe(true);
    sub.unsubscribe();
  });

  it('pings every 15 seconds', async () => {
    jest.useFakeTimers();
    const { service } = setup();
    const topics: string[] = [];
    const sub = service
      .stream(DISPLAY)
      .subscribe((e: MessageEvent) =>
        topics.push(JSON.parse(e.data as string).topic),
      );
    await jest.advanceTimersByTimeAsync(15_000);
    expect(topics).toContain('ping');
    sub.unsubscribe();
  });

  it('refuses a third stream of the same token, and frees a slot on close', () => {
    const { service, open } = setup();
    const a = open();
    const b = open();
    let error: unknown;
    service.stream(DISPLAY).subscribe({ error: (e) => (error = e) });
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    a.unsubscribe();
    let again: unknown;
    const c = service.stream(DISPLAY).subscribe({ error: (e) => (again = e) });
    expect(again).toBeUndefined();
    b.unsubscribe();
    c.unsubscribe();
  });
});

describe('DisplayStreamService.assertCanOpen', () => {
  it('answers 429 before a third stream starts', () => {
    const { service, open } = setup();
    const a = open();
    expect(() => service.assertCanOpen(DISPLAY)).not.toThrow();
    const b = open();
    expect(() => service.assertCanOpen(DISPLAY)).toThrow(HttpException);
    a.unsubscribe();
    expect(() => service.assertCanOpen(DISPLAY)).not.toThrow();
    b.unsubscribe();
  });
});
