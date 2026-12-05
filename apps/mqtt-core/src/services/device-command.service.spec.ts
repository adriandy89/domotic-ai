/**
 * DeviceCommandService — a command is only ever published inside the
 * device's own home, whatever topic its stored HA-Discovery config names.
 */
import { DeviceCommandService } from './device-command.service';

const tvConfig = (cmd_t: string) => ({
  source: 'hadiscovery',
  protocol: 'wifi',
  config: {
    dev: { ids: ['tv1'], name: 'TV' },
    '~': 'home/id/home-a/wifi/tv1',
    cmps: {
      power: {
        p: 'switch',
        uniq_id: 'tv1_power',
        stat_t: '~/state',
        cmd_t,
        pl_on: 'ON',
        pl_off: 'OFF',
      },
    },
  },
});

function makeService(cmd_t: string) {
  const db = {
    device: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'd1',
        disabled: false,
        protocol: 'wifi',
        attributes: tvConfig(cmd_t),
        home: { unique_id: 'home-a' },
      }),
    },
    commandExecution: { create: jest.fn().mockResolvedValue({}) },
  };
  const mqttClient = {
    publish: jest.fn(
      (_t: string, _p: string, _o: unknown, cb: (e?: Error) => void) => cb(),
    ),
  };
  const service = new DeviceCommandService(db as any, mqttClient as any);
  return { service, mqttClient };
}

const send = (service: DeviceCommandService) =>
  service.publishCommand({
    homeUniqueId: 'home-a',
    deviceUniqueId: 'tv1',
    organizationId: 'org1',
    command: { power: 'ON' },
  });

describe('DeviceCommandService topic confinement', () => {
  it('publishes to a command topic inside the home', async () => {
    const { service, mqttClient } = makeService('~/set/power');
    await expect(send(service)).resolves.toEqual({ ok: true });
    expect(mqttClient.publish).toHaveBeenCalledWith(
      'home/id/home-a/wifi/tv1/set/power',
      'ON',
      { qos: 1 },
      expect.any(Function),
    );
  });

  it.each([
    ['another home', 'home/id/home-b/zigbee/Front Door/set'],
    ['a wildcard', 'home/id/home-a/#'],
  ])('refuses a stored command topic in %s', async (_, topic) => {
    const { service, mqttClient } = makeService(topic);
    await expect(send(service)).resolves.toMatchObject({
      ok: false,
      code: 'INVALID_COMMAND',
    });
    expect(mqttClient.publish).not.toHaveBeenCalled();
  });
});

describe('DeviceCommandService audit', () => {
  it('records which display sent a command', async () => {
    const { service, db } = makeAuditedService();
    await service.publishCommand({
      homeUniqueId: 'home-a',
      deviceUniqueId: 'tv1',
      organizationId: 'org1',
      command: { power: 'ON' },
      source: 'display',
      displayTokenId: 'dsp-1',
    });
    expect(db.commandExecution.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        device_id: 'd1',
        user_id: null,
        source: 'display',
        display_token_id: 'dsp-1',
        ok: true,
      }),
    });
  });

  it('records no display for the other sources', async () => {
    const { service, db } = makeAuditedService();
    await service.publishCommand({
      homeUniqueId: 'home-a',
      deviceUniqueId: 'tv1',
      organizationId: 'org1',
      command: { power: 'ON' },
      source: 'api',
      userId: 'u1',
    });
    expect(db.commandExecution.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'api',
        user_id: 'u1',
        display_token_id: null,
      }),
    });
  });
});

function makeAuditedService() {
  const db = {
    device: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'd1',
        disabled: false,
        protocol: 'wifi',
        attributes: tvConfig('~/set/power'),
        home: { unique_id: 'home-a' },
      }),
    },
    commandExecution: { create: jest.fn().mockResolvedValue({}) },
  };
  const mqttClient = {
    publish: jest.fn(
      (_t: string, _p: string, _o: unknown, cb: (e?: Error) => void) => cb(),
    ),
  };
  const service = new DeviceCommandService(db as any, mqttClient as any);
  return { service, db };
}
