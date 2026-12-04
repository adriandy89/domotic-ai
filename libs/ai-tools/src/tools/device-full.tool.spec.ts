import { deviceFullInfoTool } from './device-full.tool';

describe('get-device-full-info tool', () => {
  it("reads only a device in one of the user's homes", async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const store: Record<string, unknown> = {
      userId: 'u1',
      organizationId: 'org1',
      dbService: { device: { findFirst } },
    };
    const context = { requestContext: { get: (k: string) => store[k] } };

    await (deviceFullInfoTool as any).execute(
      { deviceId: '33333333-3333-3333-3333-333333333333' },
      context,
    );

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: '33333333-3333-3333-3333-333333333333',
          organization_id: 'org1',
          home: { users: { some: { user_id: 'u1' } } },
        },
      }),
    );
  });
});
