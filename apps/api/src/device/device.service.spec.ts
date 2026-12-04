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
  const service = new DeviceService(db as any, nats as any, cache as any);
  return { service, db, nats };
}

const lamp = { unique_id: '0xlamp', home: { unique_id: 'home-a' } };

describe('DeviceService.sendCommand', () => {
  it('only reaches devices in a home the user belongs to', async () => {
    const { service, db, nats } = makeService(lamp);

    await service.sendCommand({
      commandDTO: { device_id: 'd1', command: { state: 'ON' } } as any,
      organization_id: 'org1',
      user_id: 'u1',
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
      }),
    ).rejects.toThrow();
    expect(db.device.findFirst).not.toHaveBeenCalled();
    expect(nats.sendMessage).not.toHaveBeenCalled();
  });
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
