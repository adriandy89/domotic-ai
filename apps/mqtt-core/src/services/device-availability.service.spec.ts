/**
 * DeviceAvailabilityService — a device's online/offline state only comes from
 * its own home's topics, never from another home of the organization.
 */
import { DeviceAvailabilityService } from './device-availability.service';

function makeService(device: unknown) {
  const db = {
    device: {
      findUnique: jest.fn().mockResolvedValue(device),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const nats = { emit: jest.fn().mockResolvedValue(undefined) };
  const homeRegistry = {
    resolveHomeOrgId: jest.fn().mockResolvedValue('org-1'),
  };
  const service = new DeviceAvailabilityService(
    db as any,
    nats as any,
    homeRegistry as any,
  );
  return { service, db, nats };
}

const lock = {
  id: 'dev-lock',
  online: true,
  attributes: null,
  home: { id: 'h2', unique_id: 'home-2', users: [{ user_id: 'u2' }] },
};

describe('DeviceAvailabilityService', () => {
  it('marks a device offline from its own home', async () => {
    const { service, db, nats } = makeService(lock);
    await service.handleDeviceAvailability(
      'home-2',
      'zigbee',
      '0xlock',
      Buffer.from('offline'),
    );
    expect(db.device.update).toHaveBeenCalledWith({
      where: { id: 'dev-lock' },
      data: { online: false },
    });
    expect(nats.emit).toHaveBeenCalledWith(
      'mqtt-core.device.availability',
      expect.objectContaining({ deviceId: 'dev-lock', online: false }),
    );
  });

  it('ignores availability for that device from another home of the organization', async () => {
    const { service, db, nats } = makeService(lock);
    await service.handleDeviceAvailability(
      'home-1',
      'zigbee',
      '0xlock',
      Buffer.from('offline'),
    );
    expect(db.device.update).not.toHaveBeenCalled();
    expect(nats.emit).not.toHaveBeenCalled();
  });
});
