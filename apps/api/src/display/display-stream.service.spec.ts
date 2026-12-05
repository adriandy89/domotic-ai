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

/** A zigbee light: its view shows `state` and `brightness`. */
const light = (id: string) => ({
  id,
  protocol: 'zigbee',
  category: null,
  attributes: {
    definition: {
      exposes: [
        {
          type: 'light',
          features: [
            {
              type: 'binary',
              name: 'state',
              property: 'state',
              access: 7,
              value_on: 'ON',
              value_off: 'OFF',
            },
            {
              type: 'numeric',
              name: 'brightness',
              property: 'brightness',
              access: 7,
              value_min: 0,
              value_max: 254,
            },
          ],
        },
      ],
    },
  },
});

/** Lets the stream's async steps run. */
const flush = () => new Promise((r) => setImmediate(r));

function setup(valid: () => Promise<boolean> = async () => true) {
  const live = new LiveEventsService();
  const tokens = { stillValid: jest.fn(valid) };
  const db = {
    device: { findMany: jest.fn().mockResolvedValue([light('dev1')]) },
  };
  const service = new DisplayStreamService(live, tokens as any, db as any);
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
  return {
    live,
    tokens,
    db,
    service,
    received,
    open,
    done: () => completed,
  };
}

describe('DisplayStreamService', () => {
  afterEach(() => jest.useRealTimers());

  it('sends the home device events, without the recipients', async () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish({
      topic: 'sensor.data',
      payload: {
        homeId: 'h1',
        userIds: ['u1'],
        deviceId: 'dev1',
        timestamp: '2026-12-05T10:00:00.000Z',
        data: { state: 'ON', linkquality: 87 },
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
    await flush();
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

  it('turns a saved layout into a model change', async () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish({
      topic: 'home.layout.updated',
      payload: { homeId: 'h1', version: 4, userIds: ['u1'] },
    });
    await flush();
    expect(received).toEqual([{ topic: 'display.model.changed', payload: {} }]);
    sub.unsubscribe();
  });

  it('sends nothing of another home', async () => {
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
    await flush();
    expect(received).toEqual([]);
    sub.unsubscribe();
  });

  it('never sends user events, even with the home id', async () => {
    const { live, received, open } = setup();
    const sub = open();
    for (const topic of [
      'user.sensor-notification',
      'user.attributes.updated',
      'user.session.revoked',
      'something.new',
    ])
      live.publish({ topic, payload: { homeId: 'h1', userId: 'u1' } });
    await flush();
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

describe('DisplayStreamService device data', () => {
  const data = (deviceId: string, values: Record<string, unknown>) => ({
    topic: 'sensor.data',
    payload: {
      homeId: 'h1',
      userIds: [],
      deviceId,
      timestamp: 1,
      data: values,
    },
  });

  it('only sends the values the device view shows, as the snapshot does', async () => {
    const { live, received, open, db } = setup();
    const sub = open();
    live.publish(data('dev1', { brightness: 10, linkquality: 9, pin: 1234 }));
    await flush();
    expect(received).toEqual([
      {
        topic: 'sensor.data',
        payload: { deviceId: 'dev1', timestamp: 1, data: { brightness: 10 } },
      },
    ]);
    expect(db.device.findMany.mock.calls[0][0].where).toEqual({
      organization_id: 'org1',
      home_id: 'h1',
      disabled: false,
    });
    sub.unsubscribe();
  });

  it('drops the events of a device it does not show (disabled, unknown)', async () => {
    const { live, received, open } = setup();
    const sub = open();
    live.publish(data('ghost', { state: 'ON' }));
    live.publish({
      topic: 'device.availability',
      payload: { homeId: 'h1', userIds: [], deviceId: 'ghost', online: true },
    });
    live.publish(data('dev1', { linkquality: 9 }));
    await flush();
    expect(received).toEqual([]);
    sub.unsubscribe();
  });

  it('learns the devices again after a model change', async () => {
    const { live, received, open, db } = setup();
    const sub = open();
    live.publish(data('dev2', { state: 'ON' }));
    await flush();
    db.device.findMany.mockResolvedValue([light('dev1'), light('dev2')]);
    live.publish({
      topic: 'home.layout.updated',
      payload: { homeId: 'h1', version: 2, userIds: [] },
    });
    live.publish(data('dev2', { state: 'OFF' }));
    await flush();
    expect(received.map((e) => e.topic)).toEqual([
      'display.model.changed',
      'sensor.data',
    ]);
    sub.unsubscribe();
  });

  it('sends no device data while the devices cannot be read', async () => {
    const { live, received, open, db } = setup();
    db.device.findMany.mockRejectedValue(new Error('db down'));
    const sub = open();
    live.publish(data('dev1', { state: 'ON' }));
    live.publish({
      topic: 'home.status',
      payload: { homeId: 'h1', userIds: [], connected: true },
    });
    await flush();
    expect(received).toEqual([
      { topic: 'home.status', payload: { connected: true } },
    ]);
    sub.unsubscribe();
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
