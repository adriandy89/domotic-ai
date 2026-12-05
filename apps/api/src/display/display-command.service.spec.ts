/**
 * DisplayCommandService — a display commands only its home's devices, within
 * its permissions (critical actions fail closed), with absolute values, and a
 * retried request is answered without being sent twice.
 */
import { BadRequestException } from '@nestjs/common';
import { DisplayCommandService } from './display-command.service';

const DISPLAY = {
  tokenId: 'd1',
  name: 'Cocina',
  homeId: 'h1',
  homeUniqueId: 'home-u1',
  organizationId: 'org1',
  allowControl: true,
  allowCritical: false,
  language: 'es',
};
const REQ = '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a60';
const DEV = '6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c01';

const zigbee = (features: unknown[]) => ({
  definition: { exposes: [{ type: 'light', features }] },
});
const LIGHT = zigbee([
  {
    type: 'binary',
    name: 'state',
    property: 'state',
    access: 7,
    value_on: 'ON',
    value_off: 'OFF',
    value_toggle: 'TOGGLE',
  },
]);
const LOCK = {
  definition: {
    exposes: [
      {
        type: 'lock',
        features: [
          {
            type: 'binary',
            name: 'state',
            property: 'state',
            access: 7,
            value_on: 'LOCK',
            value_off: 'UNLOCK',
          },
        ],
      },
    ],
  },
};

function setup(
  device: unknown = {
    unique_id: 'Luz salón',
    name: 'Luz',
    protocol: 'zigbee',
    attributes: LIGHT,
  },
) {
  const store = new Map<string, unknown>();
  const db = { device: { findFirst: jest.fn().mockResolvedValue(device) } };
  const cache = {
    setnx: jest.fn(async (k: string, v: unknown) => {
      if (store.has(k)) return false;
      store.set(k, v);
      return true;
    }),
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: unknown) => void store.set(k, v)),
    del: jest.fn(async (k: string) => void store.delete(k)),
  };
  const nats = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) };
  const service = new DisplayCommandService(
    db as any,
    cache as any,
    nats as any,
  );
  const send = (
    display = DISPLAY,
    body: unknown = {
      requestId: REQ,
      deviceId: DEV,
      command: { state: 'OFF' },
    },
  ) => service.execute(display, body);
  return { service, db, cache, nats, store, send };
}

describe('DisplayCommandService', () => {
  it('sends a valid command to mqtt-core as the display', async () => {
    const { send, nats, db } = setup();
    await expect(send()).resolves.toEqual({ requestId: REQ, ok: true });
    expect(db.device.findFirst.mock.calls[0][0].where).toEqual({
      id: DEV,
      organization_id: 'org1',
      home_id: 'h1',
      disabled: false,
    });
    expect(nats.sendMessage).toHaveBeenCalledWith('mqtt-core.publish-command', {
      homeUniqueId: 'home-u1',
      deviceUniqueId: 'Luz salón',
      organizationId: 'org1',
      command: { state: 'OFF' },
      source: 'display',
      displayTokenId: 'd1',
    });
  });

  it('does not find a device of another home', async () => {
    const { send, nats } = setup(null);
    await expect(send()).resolves.toMatchObject({
      ok: false,
      code: 'DEVICE_NOT_FOUND',
    });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('refuses everything to a display without control', async () => {
    const { send, nats } = setup();
    await expect(
      send({ ...DISPLAY, allowControl: false }),
    ).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN_CONTROL',
    });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('refuses a lock to a display without critical actions', async () => {
    const { send, nats } = setup({
      unique_id: 'Puerta',
      name: 'Puerta',
      protocol: 'zigbee',
      attributes: LOCK,
    });
    await expect(
      send(DISPLAY, {
        requestId: REQ,
        deviceId: DEV,
        command: { state: 'UNLOCK' },
      }),
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN_CRITICAL' });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('lets a display with critical actions open the lock', async () => {
    const { send, nats } = setup({
      unique_id: 'Puerta',
      name: 'Puerta',
      protocol: 'zigbee',
      attributes: LOCK,
    });
    await expect(
      send(
        { ...DISPLAY, allowCritical: true },
        { requestId: REQ, deviceId: DEV, command: { state: 'UNLOCK' } },
      ),
    ).resolves.toEqual({ requestId: REQ, ok: true });
    expect(nats.sendMessage).toHaveBeenCalled();
  });

  it('fails closed on a device whose actions are not known', async () => {
    for (const device of [
      {
        unique_id: 'x',
        name: 'Sirena',
        protocol: 'zigbee',
        attributes: { definition: {} },
      },
      {
        unique_id: 'x',
        name: 'Rara',
        protocol: 'carrier-pigeon',
        attributes: {},
      },
    ]) {
      const { send, nats } = setup(device);
      await expect(send()).resolves.toMatchObject({
        ok: false,
        code: 'FORBIDDEN_CRITICAL',
      });
      expect(nats.sendMessage).not.toHaveBeenCalled();
    }
  });

  it('refuses a toggle: a display sends absolute values', async () => {
    const { send, nats } = setup();
    for (const value of ['TOGGLE', 'toggle'])
      await expect(
        send(DISPLAY, {
          requestId: REQ,
          deviceId: DEV,
          command: { state: value },
        }),
      ).resolves.toMatchObject({ ok: false, code: 'INVALID_COMMAND' });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['no request id', { deviceId: DEV, command: { state: 'ON' } }],
    [
      'a bad device id',
      { requestId: REQ, deviceId: 'x', command: { state: 'ON' } },
    ],
    ['an empty command', { requestId: REQ, deviceId: DEV, command: {} }],
    ['no body', null],
  ])('rejects %s', async (_, body) => {
    const { send } = setup();
    await expect(send(DISPLAY, body)).rejects.toThrow(BadRequestException);
  });

  it('answers a repeated request with the first result, without sending it again', async () => {
    const { send, nats } = setup();
    const first = await send();
    const again = await send();
    expect(again).toEqual(first);
    expect(nats.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps the requests of two displays apart', async () => {
    const { send, nats } = setup();
    await send();
    await send({ ...DISPLAY, tokenId: 'd2' });
    expect(nats.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('reports mqtt-core refusals as they are', async () => {
    const { send, nats } = setup();
    nats.sendMessage.mockResolvedValue({
      ok: false,
      code: 'RATE_LIMITED',
      error: 'Too many commands',
    });
    await expect(send()).resolves.toEqual({
      requestId: REQ,
      ok: false,
      code: 'RATE_LIMITED',
      error: 'Too many commands',
    });
  });

  it('lets a retry through when sending failed', async () => {
    const { send, nats } = setup();
    nats.sendMessage.mockRejectedValueOnce(new Error('timeout'));
    await expect(send()).resolves.toMatchObject({
      ok: false,
      code: 'PUBLISH_FAILED',
    });
    await expect(send()).resolves.toEqual({ requestId: REQ, ok: true });
    expect(nats.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('says a request is still running instead of sending it twice', async () => {
    const { send, nats, store } = setup();
    store.set(`display:cmd:d1:${REQ}`, { pending: true });
    await expect(send()).resolves.toMatchObject({
      ok: false,
      code: 'IN_PROGRESS',
    });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });
});
