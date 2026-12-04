/**
 * executeOneCommand — the one path the AI agent, MCP, xiaozhi and Alexa use
 * to make a device act. It must only reach devices in a home the acting user
 * belongs to (same organization), whatever their role.
 */
import { executeOneCommand } from './send-device-command.tool';

const lamp = {
  id: 'd1',
  unique_id: '0xlamp',
  name: 'Lamp',
  protocol: 'zigbee',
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
          ],
        },
      ],
    },
  },
  home: { unique_id: 'home-a' },
};

function setup(found: unknown) {
  const findFirst = jest.fn().mockResolvedValue(found);
  const findUnique = jest.fn().mockResolvedValue(found);
  const sendMessage = jest.fn().mockResolvedValue({ ok: true });
  const deps = {
    dbService: { device: { findFirst, findUnique } } as any,
    natsClient: { sendMessage } as any,
    organizationId: 'org1',
    userId: 'u1',
    role: 'USER' as string | undefined,
  };
  return { deps, findFirst, findUnique, sendMessage };
}

describe('executeOneCommand', () => {
  it("looks the device up in the user's homes of the organization only", async () => {
    const { deps, findFirst, sendMessage } = setup(lamp);

    const result = await executeOneCommand(deps, 'd1', { state: 'ON' });

    expect(result.success).toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'd1',
          disabled: false,
          organization_id: 'org1',
          home: { users: { some: { user_id: 'u1' } } },
        },
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith(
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
    const { deps, sendMessage } = setup(null);

    const result = await executeOneCommand(deps, 'd-other', { state: 'ON' });

    expect(result).toMatchObject({ success: false });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('fails closed without a user', async () => {
    const { deps, findFirst, sendMessage } = setup(lamp);

    await expect(
      executeOneCommand({ ...deps, userId: '' }, 'd1', { state: 'ON' }),
    ).rejects.toThrow();
    expect(findFirst).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('executeOneCommand role check (locks and sirens)', () => {
  const doorLock = {
    ...lamp,
    id: 'd2',
    unique_id: '0xlock',
    name: 'Front door',
    attributes: {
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
    },
  };

  it.each(['USER', 'GUEST', undefined])(
    'refuses to unlock for role %s, publishing nothing',
    async (role) => {
      const { deps, sendMessage } = setup(doorLock);
      const result = await executeOneCommand({ ...deps, role }, 'd2', {
        state: 'UNLOCK',
      });
      expect(result).toMatchObject({ success: false, code: 'FORBIDDEN_ROLE' });
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it.each(['MANAGER', 'ADMIN'])('lets a %s unlock', async (role) => {
    const { deps, sendMessage } = setup(doorLock);
    const result = await executeOneCommand({ ...deps, role }, 'd2', {
      state: 'UNLOCK',
    });
    expect(result.success).toBe(true);
    expect(sendMessage).toHaveBeenCalled();
  });

  it.each([
    [{ state_: 'UNLOCK' }],
    [{ state_left: 'UNLOCK' }],
    [
      {
        write: { cluster: 'closuresDoorLock', payload: { autoRelockTime: 0 } },
      },
    ],
  ])(
    'refuses a USER the meta-controls that reach the lock: %j',
    async (command) => {
      const { deps, sendMessage } = setup(doorLock);
      const result = await executeOneCommand(
        { ...deps, role: 'USER' },
        'd2',
        command,
      );
      expect(result).toMatchObject({ success: false, code: 'FORBIDDEN_ROLE' });
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it.each(['GUEST', undefined, 'OWNER'])(
    'leaves role %p read-only: not even a light, publishing nothing',
    async (role) => {
      const { deps, sendMessage } = setup(lamp);
      const result = await executeOneCommand({ ...deps, role }, 'd1', {
        state: 'ON',
      });
      expect(result).toMatchObject({ success: false, code: 'FORBIDDEN_ROLE' });
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it('still lets a USER switch a light', async () => {
    const { deps, sendMessage } = setup(lamp);
    const result = await executeOneCommand({ ...deps, role: 'USER' }, 'd1', {
      state: 'ON',
    });
    expect(result.success).toBe(true);
    expect(sendMessage).toHaveBeenCalled();
  });
});
