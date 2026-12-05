/**
 * DeviceService — device actions are scoped to the user's organization AND a
 * home the user belongs to (CLAUDE.md rule 4), whatever their role.
 */
import { DeviceService } from './device.service';

const member = (user_id: string) => ({
  organization_id: 'org1',
  home: { users: { some: { user_id } } },
});

function makeService(device: unknown = null) {
  const db = {
    device: {
      findFirst: jest.fn().mockResolvedValue(device),
      findUnique: jest.fn().mockResolvedValue(device),
      update: jest.fn().mockResolvedValue({ id: 'd1', x: 10, y: 20 }),
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    deviceLearnedCommands: {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({ device_id: 'd1' }),
      delete: jest.fn().mockResolvedValue({ device_id: 'd1' }),
    },
    home: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === 'h-own'
            ? { id: 'h-own', organization_id: 'org1' }
            : { id: where.id, organization_id: 'org-other' },
        ),
      ),
    },
  };
  const nats = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) };
  const cache = {};
  const edgeSync = { notifyByHomeId: jest.fn().mockResolvedValue(undefined) };
  const service = new DeviceService(
    db as any,
    nats as any,
    cache as any,
    edgeSync as any,
  );
  return { service, db, nats, edgeSync };
}

const zigbee = (expose: Record<string, unknown>) => ({
  definition: { exposes: [expose] },
});
const lamp = {
  unique_id: '0xlamp',
  protocol: 'zigbee',
  attributes: zigbee({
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
    ],
  }),
  home: { unique_id: 'home-a' },
};
const doorLock = {
  unique_id: '0xlock',
  protocol: 'zigbee',
  attributes: zigbee({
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
  }),
  home: { unique_id: 'home-a' },
};

describe('DeviceService.sendCommand', () => {
  it('only reaches devices in a home the user belongs to', async () => {
    const { service, db, nats } = makeService(lamp);

    await service.sendCommand({
      commandDTO: { device_id: 'd1', command: { state: 'ON' } } as any,
      organization_id: 'org1',
      user_id: 'u1',
      role: 'MANAGER',
    });

    expect(db.device.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'd1', disabled: false, ...member('u1') },
      }),
    );
    expect(nats.sendMessage).toHaveBeenCalledWith(
      'mqtt-core.publish-command',
      expect.objectContaining({
        homeUniqueId: 'home-a',
        deviceUniqueId: '0xlamp',
        organizationId: 'org1',
        userId: 'u1',
      }),
    );
  });

  it('publishes nothing for a device outside the user homes', async () => {
    const { service, nats } = makeService(null);

    const result = await service.sendCommand({
      commandDTO: { device_id: 'd-other', command: { state: 'ON' } } as any,
      organization_id: 'org1',
      user_id: 'u1',
      role: 'MANAGER',
    });

    expect(result).toMatchObject({ ok: false, code: 'DEVICE_NOT_FOUND' });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('fails closed without a user', async () => {
    const { service, db, nats } = makeService(lamp);

    await expect(
      service.sendCommand({
        commandDTO: { device_id: 'd1', command: { state: 'ON' } } as any,
        organization_id: 'org1',
        user_id: '',
        role: 'MANAGER',
      }),
    ).rejects.toThrow();
    expect(db.device.findFirst).not.toHaveBeenCalled();
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });
});

describe('DeviceService.sendCommand roles (same rules as the AI channels)', () => {
  const send = (
    service: DeviceService,
    role: string,
    command: Record<string, unknown>,
  ) =>
    service.sendCommand({
      commandDTO: { device_id: 'd1', command } as any,
      organization_id: 'org1',
      user_id: 'u1',
      role,
    });

  it('lets a USER switch a light', async () => {
    const { service, nats } = makeService(lamp);
    await expect(send(service, 'USER', { state: 'ON' })).resolves.toEqual({
      ok: true,
    });
    expect(nats.sendMessage).toHaveBeenCalled();
  });

  it.each([
    [{ state: 'UNLOCK' }],
    [{ state_left: 'UNLOCK' }],
    [{ write: { cluster: 'closuresDoorLock', payload: {} } }],
  ])('refuses a USER the lock: %j', async (command) => {
    const { service, nats } = makeService(doorLock);
    await expect(send(service, 'USER', command)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ROLE',
    });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it.each(['MANAGER', 'ADMIN'])('lets a %s unlock', async (role) => {
    const { service, nats } = makeService(doorLock);
    await expect(send(service, role, { state: 'UNLOCK' })).resolves.toEqual({
      ok: true,
    });
    expect(nats.sendMessage).toHaveBeenCalled();
  });

  it('refuses a USER every command to a lock, a keypad PIN included', async () => {
    const { service, nats } = makeService(doorLock);
    await expect(
      send(service, 'USER', { pin_code: { user: 5, pin_code: 246810 } }),
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  // An alarm panel or siren from HA Discovery, or a zigbee device without
  // exposes: nothing says what the command does.
  const unmodelled = {
    ...lamp,
    protocol: 'zigbee',
    attributes: { definition: { exposes: [] } },
  };

  it('refuses a USER a device whose actions are not known', async () => {
    const { service, nats } = makeService(unmodelled);
    await expect(
      send(service, 'USER', { panel: 'DISARM' }),
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });

  it('still lets a MANAGER send to a device whose actions are not known', async () => {
    const { service, nats } = makeService(unmodelled);
    await expect(
      send(service, 'MANAGER', { panel: 'DISARM' }),
    ).resolves.toEqual({ ok: true });
    expect(nats.sendMessage).toHaveBeenCalled();
  });

  it.each(['GUEST', 'unknown'])(
    'leaves %s read-only even if it reached the endpoint',
    async (role) => {
      const { service, nats } = makeService(lamp);
      await expect(send(service, role, { state: 'ON' })).resolves.toMatchObject(
        { ok: false, code: 'FORBIDDEN_ROLE' },
      );
      expect(nats.sendMessage).not.toHaveBeenCalled();
    },
  );
});

describe('DeviceService.updatePosition', () => {
  const position = { x: 10, y: 20, show_on_map: true };

  it('updates only a device in a home the user belongs to', async () => {
    const { service, db } = makeService();

    const result = await service.updatePosition(
      'd1',
      position as any,
      'org1',
      'u1',
    );

    expect(result.ok).toBe(true);
    expect(db.device.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'd1', ...member('u1') },
        data: position,
      }),
    );
  });

  it('refuses when the device is not in the user homes', async () => {
    const { service, db } = makeService();
    db.device.update.mockRejectedValue(
      Object.assign(new Error('not found'), { code: 'P2025' }),
    );

    await expect(
      service.updatePosition('d-other', position as any, 'org1', 'u1'),
    ).rejects.toThrow('device not found');
  });

  it('fails closed without a user', async () => {
    const { service, db } = makeService();

    await expect(
      service.updatePosition('d1', position as any, 'org1', ''),
    ).rejects.toThrow();
    expect(db.device.update).not.toHaveBeenCalled();
  });
});

describe('DeviceService.update', () => {
  it('refuses to move a device into a home of another organization', async () => {
    const { service, db } = makeService();

    await expect(
      service.update('d1', { home_id: 'h-victim' } as any, 'org1'),
    ).rejects.toThrow();
    expect(db.device.update).not.toHaveBeenCalled();
  });

  it('moves a device within its organization', async () => {
    const { service, db } = makeService();

    await service.update('d1', { home_id: 'h-own' } as any, 'org1');
    expect(db.device.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { home_id: 'h-own' } }),
    );
  });
});

describe('DeviceService management scope (enable/disable, learned commands)', () => {
  const manager = { id: 'u1', role: 'MANAGER', organization_id: 'org1' };
  const admin = { id: 'u9', role: 'ADMIN', organization_id: 'org1' };

  it('lets a MANAGER disable only devices in their homes', async () => {
    const { service, db } = makeService();
    await service.disableMany(['d1'], manager);
    expect(db.device.count).toHaveBeenCalledWith({
      where: { id: { in: ['d1'] }, ...member('u1') },
    });
    expect(db.device.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['d1'] }, ...member('u1') },
      data: { disabled: true },
    });
  });

  it.each(['disableMany', 'enableMany'] as const)(
    '%s refuses a device of a home the MANAGER is not in, changing nothing',
    async (method) => {
      const { service, db } = makeService();
      db.device.count.mockResolvedValue(0);
      await expect(service[method](['d-other'], manager)).rejects.toThrow();
      expect(db.device.updateMany).not.toHaveBeenCalled();
    },
  );

  it('lets an ADMIN manage every device of the organization', async () => {
    const { service, db } = makeService();
    await service.enableMany(['d1', 'd1'], admin);
    expect(db.device.count).toHaveBeenCalledWith({
      where: { id: { in: ['d1'] }, organization_id: 'org1' },
    });
    expect(db.device.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { disabled: false } }),
    );
  });

  it('scopes learned commands to the homes of a MANAGER', async () => {
    const { service, db } = makeService();
    db.device.count.mockResolvedValue(0);
    await expect(
      service.createCommand({
        commandDTO: { device_id: 'd-other', name: 'TV on', command: {} } as any,
        user: manager,
      }),
    ).rejects.toThrow();
    expect(db.deviceLearnedCommands.create).not.toHaveBeenCalled();

    await service.updateCommandName({
      id: 'c1',
      commandDTO: { name: 'x' } as any,
      user: manager,
    });
    expect(db.deviceLearnedCommands.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c1', device: member('u1') } }),
    );

    await service.deleteCommand({ id: 'c1', user: manager });
    expect(db.deviceLearnedCommands.delete).toHaveBeenCalledWith({
      where: { id: 'c1', device: member('u1') },
    });
  });
});

// The edge bundle lists what a home's displays may command through the hub
// (enabled devices of the home): any change to that set republishes it.
describe('DeviceService republishes the edge bundle of the homes it changes', () => {
  const admin = { id: 'u9', role: 'ADMIN', organization_id: 'org1' };

  it.each(['disableMany', 'enableMany'] as const)(
    '%s: once per home of the devices',
    async (method) => {
      const { service, db, edgeSync } = makeService();
      db.device.count.mockResolvedValue(4);
      db.device.findMany.mockResolvedValue([
        { id: 'd1', home_id: 'h1' },
        { id: 'd2', home_id: 'h1' },
        { id: 'd3', home_id: null },
        { id: 'd4', home_id: 'h2' },
      ]);
      await service[method](['d1', 'd2', 'd3', 'd4'], admin);
      expect(edgeSync.notifyByHomeId.mock.calls).toEqual([['h1'], ['h2']]);
    },
  );

  it('update: the home it left and the one it joined', async () => {
    const { service, db, edgeSync } = makeService({ id: 'd1', home_id: 'h-old' });
    db.device.update.mockResolvedValue({ id: 'd1', home_id: 'h-own' });
    await service.update('d1', { home_id: 'h-own' } as any, 'org1');
    expect(edgeSync.notifyByHomeId.mock.calls).toEqual([['h-old'], ['h-own']]);
  });

  it('delete: the home it was in', async () => {
    const { service, db, edgeSync } = makeService();
    (db.device as any).delete = jest.fn().mockResolvedValue({ home_id: 'h1' });
    await service.delete('d1', 'org1');
    expect(edgeSync.notifyByHomeId).toHaveBeenCalledWith('h1');
  });

  it('a failed republish does not fail the change', async () => {
    const { service, db, edgeSync } = makeService();
    db.device.findMany.mockResolvedValue([{ id: 'd1', home_id: 'h1' }]);
    edgeSync.notifyByHomeId.mockRejectedValue(new Error('db down'));
    await expect(service.enableMany(['d1'], admin)).resolves.toEqual({ ok: true });
  });
});
